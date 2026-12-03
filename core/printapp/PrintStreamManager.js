"use strict";

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class PrintStreamManager {
    constructor(options) {
        if (!options?.spoolDirectory) throw new Error("spoolDirectory is required");
        if (typeof options.authorizeQueue !== "function") throw new Error("authorizeQueue callback is required");
        if (typeof options.submitSpool !== "function") throw new Error("submitSpool callback is required");

        this.spoolDirectory = path.resolve(options.spoolDirectory);
        this.authorizeQueue = options.authorizeQueue;
        this.submitSpool = options.submitSpool;
        this.maxJobSize = options.maxJobSize ?? 100 * 1024 * 1024;
        this.maxChunkSize = options.maxChunkSize ?? 256 * 1024;
        this.transferTtlMs = options.transferTtlMs ?? 5 * 60 * 1000;
        this.transfers = new Map();
        this.timer = setInterval(() => this.cleanupExpired().catch(() => {}), 30_000);
        this.timer.unref?.();
    }

    async initialize() {
        await fs.promises.mkdir(this.spoolDirectory, { recursive: true });
    }

    async begin(socket, payload) {
        const session = socket.data?.printApp;
        if (!session) throw this.error("UNAUTHENTICATED", "PrintApp ist nicht registriert.");

        const queueId = payload?.queueId;
        const expectedSize = Number(payload?.size);
        if (queueId === undefined || queueId === null || String(queueId).length === 0)
            throw this.error("INVALID_QUEUE", "queueId fehlt.");
        if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 || expectedSize > this.maxJobSize)
            throw this.error("INVALID_SIZE", "Ungültige oder zu große Druckdatei.");

        const allowed = await this.authorizeQueue({
            userId: session.userId,
            clientId: session.clientId,
            queueId
        });
        if (!allowed) throw this.error("QUEUE_FORBIDDEN", "Der Benutzer ist dieser Queue nicht zugeordnet.");

        const transferId = crypto.randomUUID();
        const spoolPath = path.join(this.spoolDirectory, `${transferId}.part`);
        const output = fs.createWriteStream(spoolPath, { flags: "wx" });

        await new Promise((resolve, reject) => {
            output.once("open", resolve);
            output.once("error", reject);
        });

        const transfer = {
            transferId,
            socketId: socket.id,
            userId: session.userId,
            clientId: session.clientId,
            queueId,
            fileName: this.safeFileName(payload.fileName),
            contentType: String(payload.contentType || "application/octet-stream").slice(0, 120),
            expectedSize,
            receivedSize: 0,
            nextSequence: 0,
            output,
            spoolPath,
            hash: crypto.createHash("sha256"),
            createdAt: Date.now(),
            state: "receiving"
        };

        this.transfers.set(transferId, transfer);
        return { transferId, chunkSize: this.maxChunkSize };
    }

    async writeChunk(socket, payload) {
        const transfer = this.getOwnedTransfer(socket, payload?.transferId);
        if (transfer.state !== "receiving") throw this.error("TRANSFER_CLOSED", "Transfer ist nicht aktiv.");

        const sequence = Number(payload.sequence);
        if (!Number.isSafeInteger(sequence) || sequence !== transfer.nextSequence)
            throw this.error("INVALID_SEQUENCE", `Erwartet wurde Chunk ${transfer.nextSequence}.`);

        const chunk = payload.chunk;
        if (!Buffer.isBuffer(chunk) && !(chunk instanceof Uint8Array))
            throw this.error("INVALID_CHUNK", "Chunk muss binär übertragen werden.");

        const buffer = Buffer.from(chunk);
        if (buffer.length === 0 || buffer.length > this.maxChunkSize)
            throw this.error("INVALID_CHUNK_SIZE", "Chunk-Größe ist ungültig.");
        if (transfer.receivedSize + buffer.length > transfer.expectedSize)
            throw this.error("SIZE_OVERFLOW", "Mehr Daten empfangen als angekündigt.");

        await new Promise((resolve, reject) => {
            transfer.output.write(buffer, error => error ? reject(error) : resolve());
        });

        transfer.hash.update(buffer);
        transfer.receivedSize += buffer.length;
        transfer.nextSequence++;
        return { receivedSize: transfer.receivedSize, nextSequence: transfer.nextSequence };
    }

    async end(socket, payload) {
        const transfer = this.getOwnedTransfer(socket, payload?.transferId);
        if (transfer.state !== "receiving") throw this.error("TRANSFER_CLOSED", "Transfer ist nicht aktiv.");
        if (transfer.receivedSize !== transfer.expectedSize)
            throw this.error("INCOMPLETE_TRANSFER", `Empfangen: ${transfer.receivedSize}, erwartet: ${transfer.expectedSize}.`);
        if (Number(payload.chunkCount) !== transfer.nextSequence)
            throw this.error("CHUNK_COUNT_MISMATCH", "Chunk-Anzahl stimmt nicht überein.");

        const digest = transfer.hash.digest("hex");
        if (payload.sha256 && String(payload.sha256).toLowerCase() !== digest)
            throw this.error("CHECKSUM_MISMATCH", "SHA-256-Prüfsumme stimmt nicht überein.");

        transfer.state = "finalizing";
        await new Promise((resolve, reject) => {
            transfer.output.once("finish", resolve);
            transfer.output.once("error", reject);
            transfer.output.end();
        });

        try {
            const result = await this.submitSpool({
                spoolPath: transfer.spoolPath,
                fileName: transfer.fileName,
                contentType: transfer.contentType,
                size: transfer.receivedSize,
                sha256: digest,
                userId: transfer.userId,
                clientId: transfer.clientId,
                queueId: transfer.queueId
            });

            this.transfers.delete(transfer.transferId);
            return { jobId: result?.id ?? result?.jobId ?? null, sha256: digest, size: transfer.receivedSize };
        } catch (error) {
            await this.destroyTransfer(transfer);
            throw error;
        }
    }

    async abort(socket, payload) {
        const transfer = this.getOwnedTransfer(socket, payload?.transferId);
        await this.destroyTransfer(transfer);
        return { aborted: true };
    }

    async cleanupSocket(socketId) {
        const matches = [...this.transfers.values()].filter(x => x.socketId === socketId);
        await Promise.all(matches.map(x => this.destroyTransfer(x)));
    }

    async cleanupExpired() {
        const cutoff = Date.now() - this.transferTtlMs;
        const matches = [...this.transfers.values()].filter(x => x.createdAt < cutoff);
        await Promise.all(matches.map(x => this.destroyTransfer(x)));
    }

    async destroyTransfer(transfer) {
        this.transfers.delete(transfer.transferId);
        if (!transfer.output.closed) {
            const closed = new Promise(resolve => transfer.output.once("close", resolve));
            transfer.output.destroy();
            await closed;
        }
        await fs.promises.rm(transfer.spoolPath, { force: true }).catch(() => {});
    }

    getOwnedTransfer(socket, transferId) {
        const transfer = this.transfers.get(String(transferId || ""));
        if (!transfer || transfer.socketId !== socket.id)
            throw this.error("TRANSFER_NOT_FOUND", "Transfer nicht gefunden.");
        return transfer;
    }

    safeFileName(value) {
        const name = path.basename(String(value || "print-job.bin")).replace(/[^\w.\-() ]/g, "_").slice(0, 180);
        return name || "print-job.bin";
    }

    error(code, message) {
        const error = new Error(message);
        error.code = code;
        return error;
    }

    async dispose() {
        clearInterval(this.timer);
        await Promise.all([...this.transfers.values()].map(x => this.destroyTransfer(x)));
    }
}

module.exports = PrintStreamManager;