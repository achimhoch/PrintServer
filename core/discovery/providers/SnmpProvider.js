"use strict";

const net = require("net");

const DiscoveryProvider = require("../DiscoveryProvider"); 

const logger = require("../../logging/LogManager").getLogger("SnmpProvider");   

const SnmpClient = require("../../snmp/SnmpClient");
const SnmpPrinterMib = require("../../snmp/SnmpPrinterMib");
const SnmpManufacturer = require("../../snmp/SnmpManufacturer"); 

class SnmpProvider extends DiscoveryProvider {

    constructor(options = {}, dependencies = {}) {

        super({

            name: "SnmpProvider",

            type: "snmp",

            enabled: options.enabled !== false,

            ...options

        });

        this.options = {

            enabled: true,

            version: "2c",

            community: "public",

            port: 161,

            timeout: 3000,

            retries: 1,

            concurrency: 8,

            maxHosts: 65536,

            maxRows: 1000,

            subnets: [],

            excludeIps: [],

            ippPort: 631,

            monitoring: {

                enabled: true,

                interval: 60000

            },

            ...options

        };

        this.printerRepository =
            dependencies.printerRepository || null;

        this.client = new SnmpClient({
            ...this.options,
            /*port: this.options.port,
            timeout: this.options.timeout,
            retries: this.options.retries,*/
            maxRows: this.options.maxRows

        });

        this.mib = new SnmpPrinterMib(
            this.client
        );

        this.monitorTimer = null;

        this.initialized = false;
        this.running = false;

    }
    //----------------------------------------------------------
    // Initialisieren
    //----------------------------------------------------------

    async initialize() {
        if (this.initialized) 
            return;

        /*if (!this.driver) {
            logger.error("Ipp-Treiber benötigt.");
            throw new Error("IPPScanProvider: IPP-Treiber wird benötigt.");
        }*/

        await super.initialize();
        logger.info("SnmpProvider initialisiert...");
    }


    // --------------------------------------------------
    // Start
    // --------------------------------------------------

    async start() {

        if (!this.options.enabled) {
            return;
        }

        if (this.running) {
            return;
        }

        await super.start();

        if (
            this.options.monitoring.enabled &&
            this.printerRepository
        ) {

            this.monitorTimer = setInterval(

                () => this.monitorPrinters(),

                this.options.monitoring.interval

            );

            this.monitorTimer.unref?.();

        }

    }

    // --------------------------------------------------
    // Stop
    // --------------------------------------------------

    async stop() {

        if (this.monitorTimer) {

            clearInterval(this.monitorTimer);

            this.monitorTimer = null;

        }

        await super.stop();

    }
    //---------------------------------------------------
    //Safe Session
    //---------------------------------------------------
    createSafeSession(ip) {
        const session = this.client.createSession(ip);

        session.on("error", (error) => {
            logger.error(`[SNMP] Session-Fehler bei: ${ip} : ${error.message} `);

            this.emit("hostError", {
                ip,
                message: error.message,
                source: "snmp-session"
            });
        });

        return session;
    }
    // --------------------------------------------------
    // Discovery Scan
    // --------------------------------------------------

    async scan() {

        if (!this.running || !this.options.enabled) {
            return [];
        }

        await super.scan();

        const ips = this.getTargetIps();
        //console.log(ips);
        const discovered = [];

        let index = 0;

        const worker = async () => {

            while (
                this.running &&
                index < ips.length
            ) {

                const ip = ips[index++];

                try {

                    const printer =
                        await this.scanHost(ip); 


                    if (printer) {

                        discovered.push(printer);

                        this.found(printer);

                    }

                } catch (error) {

                    this.error(error);

                }

            }

        };

        const workers = [];

        const count = Math.min(
            this.options.concurrency,
            ips.length
        );

        for (let i = 0; i < count; i++) {

            workers.push(worker());

        }

        await Promise.all(workers); 
        //console.log(discovered);
        return discovered;

    }
    //----------------------------------------------------------
    // SNMP-Profil für Drucker auswählen
    //----------------------------------------------------------

    /*getProfileForIp() {

        
        const targets = this.options.targets || {};
        const profiles = this.options.profiles || {};

        const profileName =
            targets[ip] ||
            this.options.defaultProfile;

        const profile = profiles[profileName];

        if (!profile) {
            throw new Error(
                `SNMP profile not found for ${ip}: ${profileName}`
            );
        }

        return {
            ...profile,
            port: this.options.port,
            timeout: this.options.timeout,
            retries: this.options.retries
        };
    }*/

    // --------------------------------------------------
    // IP-Adressen ermitteln
    // -------------------------------------------------- 

    getTargetIps() {

        const addresses = new Set();

        for (const subnet of this.options.subnets) {

            for (const ip of this.expandSubnet(subnet)) {

                addresses.add(ip);

            }

        }

        for (const ip of this.options.excludeIps) {

            addresses.delete(ip);

        }

        return [...addresses];

    }

    // --------------------------------------------------
    // IPv4 / CIDR
    // --------------------------------------------------

    expandSubnet(value) {

        let cidr = String(value).trim();

        // Unterstützt auch die bisherige
        // Schreibweise 141.13.14 als /24.

        if (!cidr.includes("/")) {

            if (net.isIP(cidr) === 4) {
                cidr += "/32";
            } else {
                cidr += ".0/24";
            }

        }

        const [address, prefixValue] = cidr.split("/");

        if (net.isIP(address) !== 4) {

            throw new Error(
                `Ungültiges SNMP-Netzwerk: ${cidr}`
            );

        }

        const prefix = Number(prefixValue);

        if (
            !Number.isInteger(prefix) ||
            prefix < 0 ||
            prefix > 32
        ) {

            throw new Error(
                `Ungültiger CIDR-Prefix: ${cidr}`
            );

        }

        const parts = address.split(".").map(Number);

        const number = (
            parts[0] * 16777216 +
            parts[1] * 65536 +
            parts[2] * 256 +
            parts[3]
        );

        const blockSize = 2 ** (32 - prefix);

        const network =
            Math.floor(number / blockSize) * blockSize;

        const count = Math.min(
            blockSize,
            this.options.maxHosts
        );

        if (blockSize > this.options.maxHosts) {

            throw new Error(
                `SNMP-Netzwerk ${cidr} überschreitet maxHosts.`
            );

        }

        const start =
            prefix <= 30
                ? network + 1
                : network;

        const end =
            prefix <= 30
                ? network + blockSize - 2
                : network + blockSize - 1;

        const result = [];

        for (
            let current = start;
            current <= end && result.length < count;
            current++
        ) {

            result.push([

                Math.floor(current / 16777216) % 256,

                Math.floor(current / 65536) % 256,

                Math.floor(current / 256) % 256,

                current % 256

            ].join("."));

        }

        return result;

    }

    // --------------------------------------------------
    // Einzelnen Drucker erkennen
    // --------------------------------------------------

    async scanHost(ip) {

        if (!this.running) {
            return null;
        }

        //const profile = this.getProfileForIp(ip)
        //console.log(profile);
       //const session = this.createSafeSession(ip);
        let session = null;

        try {

            session = this.createSafeSession(ip);

            const system = await this.client.get(
                session,
                [

                    "1.3.6.1.2.1.1.1.0",

                    "1.3.6.1.2.1.1.2.0",

                    "1.3.6.1.2.1.1.5.0",

                    "1.3.6.1.2.1.1.6.0"

                ]
            );

            const description = system[0] || "";
            const objectId = system[1] || "";
            const sysName = system[2] || "";
            const location = system[3] || "";

            if (
                !description &&
                !objectId &&
                !sysName
            ) {
                return null;
            }

            const vendor = SnmpManufacturer.identify(
                description,
                objectId
            );

            const mibData = await this.readMibSafe(session);

            // Nur Drucker übernehmen.
            if (
                !this.looksLikePrinter(
                    description,
                    objectId,
                    sysName,
                    mibData
                )
            ) {
                return null;
            }

            const printerName =
                mibData.name ||
                sysName ||
                `${vendor.manufacturer} ${ip}`.trim();

            const now = new Date();

            return {

                id: `snmp-${ip}`,

                name: printerName,

                ip,

                host: ip,

                port: this.options.ippPort,

                uri:
                    `ipp://${ip}:${this.options.ippPort}/ipp/print`,

                protocol: "ipp",

                manufacturer:
                    vendor.manufacturer,

                model:
                    vendor.model,

                serial:
                    mibData.serial || "",

                location,

                status:
                    mibData.status || "UNKNOWN",

                online: true,

                busy:
                    mibData.busy || false,

                toner:
                    mibData.toner || null,

                paper:
                    mibData.paper || null,

                pagesPrinted: 0,

                discovered: true,

                discovery: {

                    provider: "snmp",

                    version: this.options.version,

                    objectId,

                    description,

                    sysName,

                    ippVerified: false,

                    snmp: {

                        status: mibData.status,

                        alerts: mibData.alerts,

                        counters: mibData.counters,

                        hasErrors: mibData.hasErrors,

                        updatedAt: now

                    },

                    firstSeen: now,

                    lastSeen: now

                },

               

                lastSeen: now,

                lastUpdate: now

            };

        } catch (error) {

            if (!this.isTimeoutError(error)) {

                this.emit("hostError", {

                    ip,

                    message: error.message

                });


            }

            return null;

        } finally {

            if (session) {
                this.client.close(session);
            }
        }

    }

    // --------------------------------------------------
    // Printer-MIB sicher auslesen
    // --------------------------------------------------

    async readMibSafe(session) {

        try {

            return await this.mib.read(session);

        } catch (error) {

            return {

                status: "UNKNOWN",

                busy: false,

                toner: null,

                paper: null,

                alerts: [],

                counters: [],

                hasErrors: false,

                name: "",

                serial: ""

            };

        }

    }

    // --------------------------------------------------
    // Druckererkennung
    // --------------------------------------------------

    looksLikePrinter(
        description,
        objectId,
        sysName,
        mibData
    ) {

        if (
            mibData.name ||
            mibData.serial
        ) {
            return true;
        }

        const text = [

            description,

            objectId,

            sysName

        ].join(" ").toLowerCase();

        const keywords = [

            "printer",
            "printing",
            "laserjet",
            "officejet",
            "deskjet",
            "ecotank",
            "epson",
            "canon",
            "brother",
            "kyocera",
            "ricoh",
            "xerox",
            "lexmark",
            "konica",
            "oki",
            "imageclass",
            "imageclass",
            "imagerunner",
            "workcentre",
            "bizhub",
            "taskalfa"

        ];

        return keywords.some(
            keyword => text.includes(keyword)
        );

    }

    // --------------------------------------------------
    // Bekannte Drucker überwachen
    // --------------------------------------------------

    async monitorPrinters() {

        if (!this.running || !this.printerRepository) {
            return;
        }

        try {

            const printers =
                await this.printerRepository.all();

            const knownPrinters = printers.filter(printer => {

                const discovery =
                    printer.discovery || {};

                return (
                    printer.ip &&
                    (
                        discovery.provider === "snmp" ||
                        discovery.protocol === "snmp"
                    )
                );

            });

            const batchSize =
                this.options.concurrency;

            for (
                let i = 0;
                i < knownPrinters.length;
                i += batchSize
            ) {

                if (!this.running) {
                    break;
                }

                const batch = knownPrinters.slice(
                    i,
                    i + batchSize
                );

                await Promise.allSettled(

                    batch.map(printer =>
                        this.refreshPrinter(printer)
                    )

                );

            }

        } catch (error) {

            this.error(error);

        }

    }

    // --------------------------------------------------
    // Einzelnen Drucker aktualisieren
    // --------------------------------------------------

    async refreshPrinter(printer) {

        //const session = this.client.createSession(printer.ip);
        let session = null;

        try {

            session = this.createSafeSession(printer.ip);

            const mibData = await this.mib.read(session);

            const now = new Date();

            const telemetry = {

                online: true,

                status: mibData.status,

                busy: mibData.busy,

                toner: mibData.toner,

                paper: mibData.paper,

                serial: mibData.serial,

                lastSeen: now,

                lastUpdate: now,

                discovery: {

                    ...(printer.discovery || {}),

                    provider: "snmp",

                    lastSeen: now,

                    snmp: {

                        status: mibData.status,

                        alerts: mibData.alerts,

                        counters: mibData.counters,

                        hasErrors: mibData.hasErrors,

                        updatedAt: now

                    }
                }

            };

            if (this.printerRepository.updateSnmpTelemetry) {

                await this.printerRepository.updateSnmpTelemetry(
                    printer.id,
                    telemetry
                );

            } else {

                await this.printerRepository.update(
                    printer.id,
                    telemetry
                );

            }

            this.emit("telemetry", {

                printerId: printer.id,

                telemetry

            });

            return telemetry;

        } catch (error) {

            if (this.isTimeoutError(error)) {

                await this.printerRepository.update(
                    printer.id,
                    {

                        online: false,

                        status: "OFFLINE",

                        busy: false,

                        lastUpdate: new Date()

                    }
                );

            } else {

                this.emit("hostError", {

                    ip: printer.ip,

                    message: error.message

                });

            }

            return null;

        } finally {

            if (session) {
                this.client.close(session);
            }
        }

    }

    // --------------------------------------------------
    // Timeout erkennen
    // --------------------------------------------------

    isTimeoutError(error) {

        const message = String(
            error?.message || error || ""
        ).toLowerCase();

        return (

            message.includes("timeout") ||

            message.includes("timed out")

        );

    }

}

module.exports = SnmpProvider;