"use strict";
const logger = require("../../core/logging/LogManager").getLogger("PrintAppSocketHandler");

class PrintAppSocketHandler {
    constructor(io, registry, service, printStreamHandler) {
        this.io = io.of("/printapp");
        this.registry = registry;
        this.service = service;
        this.printStreamHandler = printStreamHandler;    
    }
    initialize() {
        this.io.use(async (socket, next) => {
            try {
                const auth = socket.handshake.auth || {};
                const client = await this.registry.authenticate(auth.apiKey, auth.clientId);
                if (!client) {
                    logger.warn(`PrintApp authenication rejected: ${auth.clientId || "unknown"}`);
                    return next(new Error("PRINTAPP_UNAUTHORIZED"));
                }
                socket.data.pendingPrintAppClient = client;
                socket.data.printAppMetadata = {
                    hostname: auth.hostname, platform: auth.platform, version: auth.version
                };
                next();
            } catch (error) {
                logger.error("PrintApp socket authentication failed", error); 
                next(new Error("PRINTAPP_AUTH_FAILED"));
            }
        });
        this.io.on("connection", async socket => {
            const client = socket.data.pendingPrintAppClient;
            if (!client) {
                socket.disconnect(true);
                return;
            } 
            try {
                const configuration = await this.registry.connect(
                    socket, client, socket.data.printAppMetadata || {}  
                );
                socket.join(`printapp:${client.clientId}`);

                socket.data.printApp = {
                    userId: client.userId ?? client.user?.id ?? null,
                    clientId: client.clientId

                };

                if (socket.data.printApp.userId === null) {
                    logger.warn(`PrintApp ${client.clientId} hat keinen zugewiesenen Benutzer. Fürs Drucken wird einen gültige Benutzer-Zuweisung benötigt.`);
                }

                socket.emit("printapp:registered", configuration);

                if (this.printStreamHandler) {
                    this.printStreamHandler.register(socket);
                    logger.info(`Druckenstream für Client ${client.clientId} registriert.`);
                }

                socket.on("printapp:heartbeat", async () => {
                    try { await this.registry.heartbeat(socket); }
                    catch (error) { logger.error("PrintApp heartbeat failed", error); }
                });
                socket.on("printapp:configuration:request", async () => {
                    try {
                        const fresh = await this.service.getClientConfiguration(client);
                        console.log(fresh);
                        socket.emit("printapp:config", fresh);
                    }
                    catch (error) {
                        logger.error("PrintApp Konfigurationsanforderung fehlgeschlagen");
                        socket.emit("printapp:error", {
                            code: "CONFIGURATION_FAILED",
                            message: "Konfiguration konnte nicht geladen werden."
                        });
                    }
                });

                socket.on("disconnect", () => {
                    this.registry.disconnect(socket).catch(error => logger.error("PrintApp disconnect failed", error));
                });
                
            } catch (error) {
                logger.error("PrintApp connection initialization failed", error);
                socket.disconnect(true);
            }
        });
    }
}
module.exports = PrintAppSocketHandler;