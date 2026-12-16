"use strict";
const crypto = require("crypto");

class SecretBox {
    constructor(key) {
        if (!key || String(key).length < 16) {
            throw new Error("Telemetry encryption key fehlt oder ist zu kurz. Setze PRINTSERVER_TELEMETRY_KEY (mind. 16 Zeichen).");
        }
        this.key = crypto.createHash("sha256").update(String(key)).digest();
    }
    encrypt(value) {
        if (value === undefined || value === null || value === "") return null;
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv);
        const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
        return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(".");
    }
    decrypt(value) {
        if (!value) return null;
        const [iv, tag, data] = value.split(".");
        const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64"));
        decipher.setAuthTag(Buffer.from(tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
    }
}
module.exports = SecretBox;