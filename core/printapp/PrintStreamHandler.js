"use strict";

class PrintStreamHandler {
    constructor(manager, logger = console) {
        this.manager = manager;
        this.logger = logger;
    }

    register(socket) {
        socket.on("print:begin", (payload = {}) => this.handle(socket, payload, "begin"));
        socket.on("print:chunk", (payload = {}) => this.handle(socket, payload, "chunk"));
        socket.on("print:end", (payload = {}) => this.handle(socket, payload, "end"));
        socket.on("print:abort", (payload = {}) => this.handle(socket, payload, "abort"));

        socket.on("disconnect", () => {
            this.manager.cleanupSocket(socket.id).catch(error =>
                this.logger.error?.("Print stream cleanup failed", error));
        });
    }

    async handle(socket, payload, action) {
        const requestId = String(payload.requestId || "");
        if (!requestId) return;

        try {
            let result;
            switch (action) {
                case "begin": result = await this.manager.begin(socket, payload); break;
                case "chunk": result = await this.manager.writeChunk(socket, payload); break;
                case "end": result = await this.manager.end(socket, payload); break;
                case "abort": result = await this.manager.abort(socket, payload); break;
                default: throw new Error("Unknown print stream action");
            }

            socket.emit("print:ack", { requestId, ok: true, result });
        } catch (error) {
            socket.emit("print:ack", {
                requestId,
                ok: false,
                error: { code: error.code || "PRINT_STREAM_ERROR", message: error.message || "Druckübertragung fehlgeschlagen." }
            });
        }
    }
}

module.exports = PrintStreamHandler;