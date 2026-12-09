"use strict";

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buffer } = require('stream/consumers');

class PrintStreamManager {
    constructor(options) {
        if (!options?.spoolDirectory) throw new Error("spoolDirectory is required");
        if (typeof options.authorizeQueue !== "function") throw new Error("authorizeQueue callback is required");
        if (typeof options.submitSpool !== "function") throw new Error("submitSpool callback is required");

        this.spoolDirectory = path.resolve(options.spoolDirectory);
        this.authorizeQueue = options.authorizeQueue;
        this.submitSpool = options.submitSpool;
        this.maxJobSize = options.maxJobSize ?? 100 * 1024 * 1024;
        this.maxFileSize = options.maxFileSize || 50 * 1024 * 1024
        this.maxChunkSize = options.maxChunkSize || 64 * 1024;
        this.transferTtlMs = options.transferTtlMs ?? 5 * 60 * 1000;
        this.transferTimeout = options.transferTimeout || 15 * 60 * 1000
        this.transfers = new Map();
        this.timer = setInterval(() => this.cleanupExpired().catch(() => {}), 30_000);
        this.timer.unref?.();
        this.initialized = false;
    }

    async initialize() {
        await fs.promises.mkdir(this.spoolDirectory, { recursive: true });

        this.initialized = true;

        return true;
    }

    async begin(socket, metadata = {}) {

        this.ensureInitialized();

        const client = socket.data?.printAppClient;

        if (!client) throw this.error("UNAUTHENTICATED", "PrintApp ist nicht registriert.");

        const userId = client.userId ?? client.user?.id;
        const clientId = client.clientId;

        if (!userId || !clientId){
            throw new Error("Benutzer- oder Client.ID fehlt!");
        }

        const printerId = metadata.printerId;

        if (printerId === undefined || printerId === null) {
            throw new Error("Es wurde kein Drucker ausgewählt");
        }

        /*const queueId = payload?.queueId;
        const expectedSize = Number(payload?.size);
        if (queueId === undefined || queueId === null || String(queueId).length === 0)
            throw this.error("INVALID_QUEUE", "queueId fehlt.");
        if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0 || expectedSize > this.maxJobSize)
            throw this.error("INVALID_SIZE", "Ungültige oder zu große Druckdatei.");*/
        const fileName = this.sanitizeFileName(metadata.fileName);
        const contentType = String(metadata.contentType || "appliction/octet-stream");
        const expectedSize = Number(metadata.size);
        const expectedSha256 = metadata.sha256
            ? String(metadata.sha256).toLowerCase()
            : null;

        if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
            throw new Error("Ungültige Dateigröße");
        }

        if (expectedSize > this.maxFileSize) {
            throw new Error("Datei überschreitet die maximale Größe");
        }
        
        if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
            throw new Error("Ungültiger SHA-256-Wert");
        } 

        const authorization = await this.authorizeQueue({
            userId: String(userId),
            clientId: String(clientId),
            printerId: String(printerId)
        });

        if (!authorization || !authorization.queueId) {
            throw this.error("QUEUE_FORBIDDEN", "Der Benutzer ist dieser Queue nicht zugeordnet.");
        }

         if (!authorization.printerId || String(authorization.printerId) !== String(printerId)) {
            throw new Error("Drucker ist der Queue nicht zugeordnet");
        }

        const transferId = crypto.randomUUID();
        const partPath = path.join(this.spoolDirectory, `${transferId}.part`);
        const spoolPath = path.join(this.spoolDirectory, `${transferId}.spool`);
        /*const output = fs.createWriteStream(spoolPath, { flags: "wx" });
        await new Promise((resolve, reject) => {
            output.once("open", resolve);
            output.once("error", reject);
        });*/
        const fileHandle = await fs.promises.open(partPath, "wx");
        
        const transfer = {
            transferId,
            socketId: socket.id,
            userId: String(userId),
            clientId: String(clientId),
            queueId: String(authorization.queueId),
            printerId: String(printerId),
            fileName,
            contentType,
            expectedSize,
            expectedSha256,
            receivedSize: 0,
            expectedSequence: 0,
            partPath,
            spoolPath,
            fileHandle,
            hash: crypto.createHash("sha256"),
            writeChain: Promise.resolve(),
            createdAt: Date.now(),
            lastActivity: Date.now(),
            status: "RECEIVING"
        };

        this.transfers.set(transferId, transfer);
        return { 
            success: true,
            transferId, 
            queueId: transfer.queueId,
            printerId: transfer.printerId,
            maxChunkSize: this.maxChunkSize, 
        };
    }

    async writeChunk(socket, payload = {}) {
        const transfer = this.getOwnedTransfer(socket, payload?.transferId);

        if (transfer.status !== "RECEIVING") 
            throw this.error("TRANSFER_CLOSED", "Transfer ist nicht aktiv.");

        const sequence = Number(payload.sequence);

        if (sequence !== transfer.expectedSequence)
            throw this.error("INVALID_SEQUENCE", `Erwartet wurde Chunk ${transfer.nextSequence}.`);

        const chunk = this.toBuffer(payload.data);
        if (!Buffer.isBuffer(chunk) && !(chunk instanceof Uint8Array))
            throw this.error("INVALID_CHUNK", "Chunk muss binär übertragen werden.");

         const writeOperation = transfer.writeChain.then(async () => {

            await transfer.fileHandle.writeFile(chunk);

            transfer.hash.update(chunk);

            transfer.receivedSize += chunk.length;

            transfer.expectedSequence++;

            transfer.lastActivity = Date.now();

        });

        transfer.writeChain = writeOperation;

        await writeOperation;

        return {

            success: true,

            transferId: transfer.transferId,

            sequence: sequence,

            receivedSize: transfer.receivedSize,

            expectedSize: transfer.expectedSize

        };

        /*const buffer = Buffer.from(chunk);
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
        return { receivedSize: transfer.receivedSize, nextSequence: transfer.nextSequence };*/
    }

    async end(socket, payload = {}) {
        const transfer = this.getOwnedTransfer(socket, payload?.transferId);
        if (transfer.status !== "RECEIVING") 
            throw this.error("TRANSFER_CLOSED", "Transfer ist nicht aktiv.");

        await transfer.writeChain;

        if (transfer.receivedSize !== transfer.expectedSize)
            throw this.error("INCOMPLETE_TRANSFER", `Empfangen: ${transfer.receivedSize}, erwartet: ${transfer.expectedSize}.`);

        const sha256 = transfer.hash.digest("hex");

        /*if (Number(payload.chunkCount) !== transfer.nextSequence)
            throw this.error("CHUNK_COUNT_MISMATCH", "Chunk-Anzahl stimmt nicht überein.");*/

        if (transfer.expectedSha256 && sha256 !== transfer.expectedSha256)
            throw this.error("CHECKSUM_MISMATCH", "SHA-256-Prüfsumme stimmt nicht überein.");

        await transfer.fileHandle.close();

        transfer.fileHandle = null;

        /*transfer.state = "finalizing";
        await new Promise((resolve, reject) => {
            transfer.output.once("finish", resolve);
            transfer.output.once("error", reject);
            transfer.output.end();
        });*/
        await fs.promises.rename(
                transfer.partPath,
                transfer.spoolPath
        );

        transfer.status = "SUBMITTING";

        const spool = {
            spoolPath: transfer.spoolPath,
            fileName: transfer.fileName,
            contentType: transfer.contentType,
            size: transfer.receivedSize,
            sha256,
            userId: transfer.userId,
            clientId: transfer.clientId,
            queueId: transfer.queueId,
            printerId: transfer.printerId,

        };

        try {
            const job = await this.submitSpool(spool);

            transfer.status = "COMPLETED";

            this.transfers.delete(transfer.transferId);
            
            return {
               success: true,
               transferId: transfer.transferId,
               jobId: job?.id || Job?.jobId || null,
               queueId: transfer.queueId,
               printerId: transfer.printerId,
               size: transfer.receivedSize,
               sha256
            };


        } catch (error) {
            //await this.destroyTransfer(transfer);
            transfer.status = "SUBMIT_FAILED";
            throw error;
        }
    }

    async abort(socket, payload) {
        const transfer = this.getOwnedTransfer(socket, payload?.transferId);
        await this.destroyTransfer(transfer);
        return { 
            success: true,
            transferId: transfer.transferId
        };
    }

    async cleanupSocket(socketId) {

        const transfers = Array.from(this.transfers.values());

        for (const transfer of transfers) {
            if (transfer.socketId !== socketId) {
                continue;
            }

            await this.destroyTransfer(transfer);
        }
        /*const matches = [...this.transfers.values()].filter(x => x.socketId === socketId);
        await Promise.all(matches.map(x => this.destroyTransfer(x)));*/
    }

    async cleanupExpired() {
        /*const cutoff = Date.now() - this.transferTtlMs;
        const matches = [...this.transfers.values()].filter(x => x.createdAt < cutoff);
        await Promise.all(matches.map(x => this.destroyTransfer(x)));*/

        const now = Date.now();

        for (const transfer of this.transfers.values()) {
            if (now - transfer.lastActivity > this.transferTimeout) {
                await this.destroyTransfer(transfer);
            }
        }
    }

    async destroyTransfer(transfer) {

        if(!transfer) {
            return;
        }

        this.transfers.delete(transfer.transferId);

        try {
            await transfer.writeChain;
        }
        catch (_) {

        }

        if (transfer.fileHandle) {
            try {
                await transfer.fileHandle.close();
            }
            catch (_) {

            }

            transfer.fileHandle = null;
        }

        try {
            await fs.promises.unlink(transfer.partPath);
        }
        catch (error) {
            if (error.code !== "ENOENT") {
                throw error;
            }
        }

        transfer.status = "ABORTED";
        /*if (!transfer.output.closed) {
            const closed = new Promise(resolve => transfer.output.once("close", resolve));
            transfer.output.destroy();
            await closed;
        }
        await fs.promises.rm(transfer.spoolPath, { force: true }).catch(() => {});*/
    }

    getOwnedTransfer(socket, transferId) {

        if (!transferId) {
            throw new Error("Transfer-ID fehlt. ");
        }
        const transfer = this.transfers.get(String(transferId || ""));

        if (!transfer) {
            throw this.error("TRANSFER_NOT_FOUND", "Transfer nicht gefunden.");
        }

        if (transfer.socketId !== socket.id){
            throw new Error("Keine Berechtigung für diesen Transfer");
        }
        return transfer;
    }

    /*safeFileName(value) {
        const name = path.basename(String(value || "print-job.bin")).replace(/[^\w.\-() ]/g, "_").slice(0, 180);
        return name || "print-job.bin";
    }*/

    error(code, message) {
        const error = new Error(message);
        error.code = code;
        return error;
    }

     ensureInitialized() {
        if (!this.initialized) {
            throw new Error("PrintstreamManager wurde nicht initialisiert.")
        }
    }

    sanitizeFileName(fileName) {
        const name = path.basename(String(fileName || "document.bin"));

        return name.replace(/[\x00-\x1f<>:"/\\|?*]/g, "_").slice(0,255);
    }

    toBuffer(data) {
       if (Buffer.isBuffer(data)) {
            return data;
       }

       if (data instanceof ArrayBuffer) {
            return Buffer.from(data);
       }

       if (ArrayBuffer.isView(data)) {
            return Buffer.from(
                data.buffer,
                data.byteOffset,
                data.byteLength
            );
       }

       throw new Error("Ungültiges Binärformat");
    }

    async dispose() {
        /*clearInterval(this.timer);
        await Promise.all([...this.transfers.values()].map(x => this.destroyTransfer(x)));*/

        const transfers = Array.from(this.transfers.values());

        for (const transfer of transfers) {
            await this.destroyTransfer(transfer);
        }

        this.initialized = false;
    }

   
}

module.exports = PrintStreamManager;