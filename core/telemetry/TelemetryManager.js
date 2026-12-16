"use strict";
const SnmpClient = require("../snmp/SnmpClient");
const SnmpPrinterMib = require("../snmp/SnmpPrinterMib");
const SecretBox = require("./SecretBox");
const logger = require("../logging/LogManager").getLogger("TelemetryManager");

class TelemetryManager {
    constructor({ database, eventBus, config = {} }) {
        this.database = database;
        this.eventBus = eventBus;
        this.config = { enabled: true, interval: 60000, concurrency: 8, timeout: 2500, retries: 1, version: "2c", community: "public", port: 161, ...config };
        const key = process.env.PRINTSERVER_TELEMETRY_KEY || this.config.encryptionKey;
        if (!process.env.PRINTSERVER_TELEMETRY_KEY && !this.config.encryptionKey) {
            throw new Error("Bitte PRINTSERVER_TELEMETRY_KEY konfigurieren.");
        }
        this.secretBox = new SecretBox(key);
        if (!process.env.PRINTSERVER_TELEMETRY_KEY && key === "CHANGE_ME") {
            logger.warn("Telemetry nutzt vorläufig den API-Key als Verschlüsselungsschlüssel. Setze PRINTSERVER_TELEMETRY_KEY mit einem eigenen geheimen Wert.");
        }
        this.timer = null;
        this.running = false;
        this.polling = new Set();
    }
    models() {
        return { Printer: this.database.model("Printer"), Telemetry: this.database.model("PrinterTelemetry"), SnmpConfig: this.database.model("PrinterSnmpConfig") };
    }
    async start() {
        if (this.running || !this.config.enabled) return;
        this.running = true;
        this.timer = setInterval(() => this.pollAll().catch(e => logger.error(e)), Math.max(10000, Number(this.config.interval) || 60000));
        this.timer.unref?.();
        this.pollAll().catch(error => logger.error(error));
        this.eventBus.publish("telemetry.started", { interval: this.config.interval });
    }
    async stop() { this.running = false; if (this.timer) clearInterval(this.timer); this.timer = null; }
    async pollAll() {
        const { Printer } = this.models();
        const printers = await Printer.findAll({ where: { ip: { [require("sequelize").Op.ne]: null } } });
        console.log(printers);
        const concurrency = Math.max(1, Number(this.config.concurrency) || 8);
        for (let i = 0; i < printers.length; i += concurrency) {
            if (!this.running && this.timer) break;
            await Promise.allSettled(printers.slice(i, i + concurrency).map(p => this.poll(p.id)));
        }
    }
    async getSnmpOptions(id) {
        const { SnmpConfig } = this.models();
        const row = await SnmpConfig.findOne({ where: { id } });
        if (!row) return { ...this.config, version: this.config.version || "2c" };
        if (!row.enabled) return null;
        const c = row.toJSON();
        return {
            version: c.version, port: c.port, timeout: c.timeout, retries: c.retries,
            community: this.secretBox.decrypt(c.communityEncrypted) || "public",
            v3: { username: c.username, level: c.securityLevel, authProtocol: c.authProtocol, authKey: this.secretBox.decrypt(c.authKeyEncrypted), privProtocol: c.privProtocol, privKey: this.secretBox.decrypt(c.privKeyEncrypted), context: c.context || "" }
        };
    }
    async poll(id) {
        if (this.polling.has(String(id))) 
            return this.get(id);
        this.polling.add(String(id));
        const { Printer, Telemetry } = this.models();
        let session;
        try {
            const printer = await Printer.findByPk(id);
            if (!printer) throw Object.assign(new Error("Drucker nicht gefunden"), { status: 404 });
            if (!printer.ip) throw new Error("Drucker besitzt keine IP-Adresse");
            const options = await this.getSnmpOptions(id);
            if (!options) return { printerId: Number(id), skipped: true, reason: "SNMP für diesen Drucker deaktiviert" };
            const client = new SnmpClient({ ...options, walkTimeout: options.timeout * 5, maxRows: 1000 });
            session = client.createSession(printer.ip);
            const mib = new SnmpPrinterMib(client);
            const data = await mib.read(session);
            const now = new Date();
            const payload = { printerId: Number(id), online: true, status: data.status, toner: data.toner, paper: data.paper, alerts: data.alerts, counters: data.counters, hasErrors: data.hasErrors, lastSuccessAt: now, lastAttemptAt: now, lastError: null };
            const [record] = await Telemetry.findOrCreate({ where: { id }, defaults: payload });
            await record.update(payload);
            await printer.update({ online: true, status: data.status, busy: data.busy, toner: data.toner, paper: data.paper, serial: data.serial || printer.serial, lastSeen: now, lastUpdate: now, errors: data.alerts.length });
            this.eventBus.publish("printer:telemetry", payload);
            this.eventBus.publish("printer:toner", { printerId: Number(id), toner: data.toner, updatedAt: now });
            this.eventBus.publish("printer:paper", { printerId: Number(id), paper: data.paper, updatedAt: now });
            this.eventBus.publish("printer:status", { printerId: Number(id), online: true, status: data.status, updatedAt: now });
            this.eventBus.publish("printer:online", { printerId: Number(id), online: true, updatedAt: now });
            for (const alert of data.alerts) this.eventBus.publish("printer:error", { printerId: Number(id), ...alert, updatedAt: now });
            return payload;
        } catch (error) {
            if (error.status === 404) throw error;
            const now = new Date();
            const { Telemetry, Printer } = this.models();
            const payload = { printerId: Number(id), online: false, status: "OFFLINE", lastAttemptAt: now, lastError: String(error.message || error).slice(0, 1000) };
            const [record] = await Telemetry.findOrCreate({ where: { id }, defaults: payload });
            await record.update(payload);
            await Printer.update({ online: false, status: "OFFLINE", busy: false, lastUpdate: now }, { where: { id: id } });
            this.eventBus.publish("printer:offline", payload);
            logger.warn(`SNMP-Abfrage für Drucker ${id} fehlgeschlagen: ${error.message}`);
            if (error.status) throw error;
            return payload;
        } finally {
            if (session) { try { session.close(); } catch (_) {} }
            this.polling.delete(String(id));
        }
    }
    async get(id) {
        //console.log(id);
        const { Telemetry } = this.models();
        const row = await Telemetry.findOne({ where: { id } });
        return row ? row.toJSON() : null;
    }
    async list() {
        const { Printer, Telemetry } = this.models();
        return Printer.findAll({ include: [{ model: Telemetry, as: "telemetry", required: false }] });
    }
    async saveSnmpConfig(id, input) {
        const { Printer, SnmpConfig } = this.models();
        if (!await Printer.findByPk(id)) throw Object.assign(new Error("Drucker nicht gefunden"), { status: 404 });
        const version = String(input.version || "2c").toLowerCase();
        if (!["1", "2c", "3", "v3"].includes(version)) throw new Error("SNMP-Version muss 1, 2c oder 3 sein");
        const v3 = version === "3" || version === "v3";
        const level = input.securityLevel || "authPriv";
        const port = Number(input.port || 161);
        const timeout = Number(input.timeout || 2000);
        const retries = Number(input.retries ?? 1);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SNMP-Port muss zwischen 1 und 65535 liegen");
        if (!Number.isInteger(timeout) || timeout < 250 || timeout > 60000) throw new Error("SNMP-Timeout muss zwischen 250 und 60000 ms liegen");
        if (!Number.isInteger(retries) || retries < 0 || retries > 5) throw new Error("SNMP-Wiederholungen müssen zwischen 0 und 5 liegen");
        if (v3 && level !== "noAuthNoPriv" && !["md5", "sha", "sha224", "sha256", "sha384", "sha512"].includes(String(input.authProtocol || "sha").toLowerCase())) throw new Error("Ungültiges SNMPv3 Auth-Protokoll");
        if (v3 && level === "authPriv" && !["des", "aes", "aes256b", "aes256r"].includes(String(input.privProtocol || "aes").toLowerCase())) throw new Error("Ungültiges SNMPv3 Privacy-Protokoll");
        if (v3 && !["noAuthNoPriv", "authNoPriv", "authPriv"].includes(level)) throw new Error("Ungültiges SNMPv3 Security Level");
        if (v3 && !input.username) throw new Error("SNMPv3 Benutzername fehlt");
        const existing = await SnmpConfig.findOne({ where: { printerId } });
        const data = {
            printerId: Number(id), version: v3 ? "3" : version,
            port, timeout, retries,
            communityEncrypted: input.community ? this.secretBox.encrypt(input.community) : existing?.communityEncrypted || this.secretBox.encrypt("public"),
            username: v3 ? input.username : null, securityLevel: v3 ? level : null,
            authProtocol: v3 ? String(input.authProtocol || "sha").toLowerCase() : null,
            authKeyEncrypted: !v3 ? null : (input.authKey ? this.secretBox.encrypt(input.authKey) : existing?.authKeyEncrypted || null),
            privProtocol: v3 ? String(input.privProtocol || "aes").toLowerCase() : null,
            privKeyEncrypted: !v3 ? null : (input.privKey ? this.secretBox.encrypt(input.privKey) : existing?.privKeyEncrypted || null),
            context: v3 ? input.context || "" : null, enabled: input.enabled !== false
        };
        if (v3 && level !== "noAuthNoPriv" && !data.authKeyEncrypted) throw new Error("SNMPv3 Auth-Key fehlt");
        if (v3 && level === "authPriv" && !data.privKeyEncrypted) throw new Error("SNMPv3 Privacy-Key fehlt");
        if (existing) await existing.update(data); else await SnmpConfig.create(data);
        this.eventBus.publish("printer:snmp-config", { printerId: Number(id), version: data.version, enabled: data.enabled });
        return this.getSnmpConfig(id);
    }
    async getSnmpConfig(id) {
        const { SnmpConfig } = this.models();
        const c = await SnmpConfig.findOne({ where: { id } });
        if (!c) return { printerId: Number(id), configured: false, version: this.config.version || "2c" };
        const x = c.toJSON();
        return { printerId: x.printerId, configured: true, enabled: x.enabled, version: x.version, port: x.port, timeout: x.timeout, retries: x.retries, communityConfigured: !!x.communityEncrypted, username: x.username, securityLevel: x.securityLevel, authProtocol: x.authProtocol, authKeyConfigured: !!x.authKeyEncrypted, privProtocol: x.privProtocol, privKeyConfigured: !!x.privKeyEncrypted, context: x.context };
    }
}
module.exports = TelemetryManager;