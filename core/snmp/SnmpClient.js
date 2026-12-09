"use strict";

const snmp = require("net-snmp");

class SnmpClient {

    constructor(options = {}) {

        this.options = {
            port: 161,
            timeout: 2000,
            retries: 1,
            version: "2c",
            ...options
        };

    }

    // --------------------------------------------------
    // Session erzeugen
    // --------------------------------------------------

    createSession(ip) {

        const options = {

            port: this.options.port,

            timeout: this.options.timeout,

            retries: this.options.retries,

            transport: "udp4"

        };

        const version = String(
            this.options.version
        ).toLowerCase();

        if (version === "3" || version === "v3") {

            return this.createV3Session(ip, options);

        }

        return snmp.createSession(

            ip,

            this.options.community,

            {

                ...options,

                version:
                    version === "1"
                        ? snmp.Version1
                        : snmp.Version2c

            }

        );

    }

    // --------------------------------------------------
    // SNMPv3
    // --------------------------------------------------

    createV3Session(ip, options) {

        const credentials = this.options.v3 || {};

        if (!credentials.username) {

            throw new Error(
                "SNMPv3: username fehlt."
            );

        }

        const levelName =
            credentials.level || "authPriv";

        const levels = {

            noAuthNoPriv:
                snmp.SecurityLevel.noAuthNoPriv,

            authNoPriv:
                snmp.SecurityLevel.authNoPriv,

            authPriv:
                snmp.SecurityLevel.authPriv

        };

        const level = levels[levelName];

        if (level === undefined) {

            throw new Error(
                `Ungültiges SNMPv3 Security Level: ${levelName}`
            );

        }

        const user = {

            name: credentials.username,

            level

        };

        if (levelName !== "noAuthNoPriv") {

            const authProtocol =
                snmp.AuthProtocols[credentials.authProtocol];

            if (
                authProtocol === undefined ||
                !credentials.authKey
            ) {

                throw new Error(
                    "SNMPv3: Authentifizierungsdaten fehlen."
                );

            }

            user.authProtocol = authProtocol;
            user.authKey = credentials.authKey;

        }

        if (levelName === "authPriv") {

            const privProtocol =
                snmp.PrivProtocols[credentials.privProtocol];

            if (
                privProtocol === undefined ||
                !credentials.privKey
            ) {

                throw new Error(
                    "SNMPv3: Verschlüsselungsdaten fehlen."
                );

            }

            user.privProtocol = privProtocol;
            user.privKey = credentials.privKey;

        }

        return snmp.createV3Session(

            ip,

            user,

            {

                ...options,

                context:
                    credentials.context || ""

            }

        );

    }

    // --------------------------------------------------
    // GET
    // --------------------------------------------------

    get(session, oids) {

        return new Promise((resolve, reject) => {

            session.get(oids, (error, varbinds) => {

                if (error) {
                    return reject(error);
                }

                const values = oids.map((oid, index) => {

                    const vb = varbinds[index];

                    if (
                        !vb ||
                        snmp.isVarbindError(vb)
                    ) {
                        return null;
                    }

                    return this.normalize(vb.value);

                });

                resolve(values);

            });

        });

    }

    // --------------------------------------------------
    // WALK
    // --------------------------------------------------

    walk(session, oid) {

        return new Promise((resolve, reject) => {

            const result = [];

            let finished = false;

            const timer = setTimeout(() => {

                if (finished) {
                    return;
                }

                finished = true;

                reject(
                    new Error(
                        `SNMP WALK Timeout: ${oid}`
                    )
                );

            }, this.options.walkTimeout || 15000);

            const finish = error => {

                if (finished) {
                    return;
                }

                finished = true;

                clearTimeout(timer);

                if (error) {
                    reject(error);
                } else {
                    resolve(result);
                }

            };

            session.subtree(

                oid,

                this.options.maxRepetitions || 20,

                varbinds => {

                    if (finished) {
                        return;
                    }

                    for (const vb of varbinds) {

                        if (snmp.isVarbindError(vb)) {
                            continue;
                        }

                        if (
                            result.length >=
                            (this.options.maxRows || 1000)
                        ) {
                            finish(
                                new Error(
                                    `SNMP WALK Limit erreicht: ${oid}`
                                )
                            );
                            return;
                        }

                        result.push({

                            oid: vb.oid,

                            value: this.normalize(vb.value)

                        });

                    }

                },

                finish

            );

        });

    }

    // --------------------------------------------------
    // Werte normalisieren
    // --------------------------------------------------

    normalize(value) {

        if (Buffer.isBuffer(value)) {

            return value
                .toString("utf8")
                .replace(/\0/g, "")
                .trim();

        }

        return value;

    }

    // --------------------------------------------------
    // Session schließen
    // --------------------------------------------------

    close(session) {

        if (!session) {
            return;
        }

        try {

            session.close();

        } catch (error) {

            // Session bereits geschlossen.

        }

    }

}

module.exports = SnmpClient;