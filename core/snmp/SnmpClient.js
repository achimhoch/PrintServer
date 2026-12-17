"use strict";

const snmp = require("net-snmp");
const logger = require("../logging/LogManager").getLogger("SnmpClient");

class SnmpClient {

    constructor(options = {}) {

        this.options = {
            port: 161,
            timeout: 3000,
            retries: 1,
            version: "2c",
            transport: "udp4",
            walkTimeout: 15000,
            maxRepetitions: 20,
            maxRows: 1000,
            ...options
        };

        this.sessions = new WeakMap();

    }

    // --------------------------------------------------
    // Session erzeugen
    // --------------------------------------------------

    createSession(ip) {

        if (!ip) {
            throw new Error("SNMP Target-ID wird benötigt");
        }
        //console.log(profile);
        const options = {

            port: this.options.port,
            timeout: this.options.timeout,
            retries: this.options.retries,
            transport: this.options.transport,
            strictIntRangeChecks: false

        };

        const version = String(this.options.version).toLowerCase();

        /*if (version === "1" || version === "v1") {
            
            return snmp.createSession(

                ip,

                this.requireCommunity(profile),

                {

                    ...options,

                    version: snmp.Version1

                }

            );

        }

        if (version === "2c" || version === "v2c" || version === "2") {

            return snmp.createSession(

                ip,

                this.requireCommunity(profile),

                {

                    ...options,

                    version: snmp.Version2c

                }

            );

        }*/

        let session;

        if (version === "3" || version === "v3") {

            session =  this.createV3Session(ip, options);

        } else {

            session = snmp.createSession(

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

        this.registerSession(session, ip);

        return session

    }
    //---------------------------------------------------
    //Session registrieren
    //---------------------------------------------------
    registerSession(session, ip) {
        const state = {
            ip,
            closed: false,
            pending: new Set()
        };

        this.sessions.set(session, state);

        session.on("error", (error) => {
            logger.error(`[Snmp] Session-Fehler: ${ip}: ${error.message}`);

            for (const reject of [...state.pending]) {
                reject(
                    new Error(`Snmp-Session: ${ip}: ${error.message}`)
                );
            }
        });

        session.on("close", () =>{
            state.closed = true;
        });
    }
    /*requireCommunity(profile) {
        const community = profile.community ?? this.defaults.community;

        if (typeof community !== "string" || community.length === 0) {
            throw new Error("SNMP-Community fehlt...");
        }

        return community;
    }*/

    // --------------------------------------------------
    // SNMPv3
    // --------------------------------------------------

    createV3Session(ip, options) {

        const credentials = this.options.v3 || {};

        /*const v3 = {
            ...(this.defaults.v3 || {}),
            ...(profile.v3 || {})
        };

        if (!v3.username) {*/
        if (!credentials.username) {

            throw new Error(
                "SNMPv3: username fehlt."
            );

        }

        const levelName =
            credentials.level || "authPriv";

        const levels = {

            noAuthNoPriv: snmp.SecurityLevel.noAuthNoPriv,

            authNoPriv: snmp.SecurityLevel.authNoPriv,

            authPriv: snmp.SecurityLevel.authPriv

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

            const authProtocol = snmp.AuthProtocols[credentials.authProtocol];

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
    //---------------------------------------------------
    //Operation überwachen
    //---------------------------------------------------
    track(session, operation) {
        const state = this.sessions.get(session);

        if (!state || state.closed) {
            return Promise.reject(new Error("Snmp-Session ist geschlossen"));   
        }

        return new Promise((resolve, reject) => {
            let finished = false;

            const finish = (error, result) => {
                if (finished) {
                    return;
                }
                finished = true;

                state.pending.delete(fail);

                if (error) {
                    reject(error);
                } else {
                    resolve(result);
                }
            };

            const fail = error => (
                finish(error)
            );

            state.pending.add(fail);

            try {
                operation(
                    result => finish(null, result),
                    error => finish(error)
                );
            }
            catch (error) {
                finish(error);
            }
        });
    }

    // --------------------------------------------------
    // GET
    // --------------------------------------------------

    get(session, oids) {
        //console.log(session);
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