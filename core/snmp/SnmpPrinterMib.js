"use strict";

const SnmpStatusMapper = require("./SnmpStatusMapper");

class SnmpPrinterMib {

    constructor(client, options = {}) {

        this.client = client;

        this.options = {
            maxRows: 1000,
            ...options
        };

        this.OID = {

            generalStatus:
                "1.3.6.1.2.1.43.5.1.1.1.1",

            printerName:
                "1.3.6.1.2.1.43.5.1.1.16.1",

            serialNumber:
                "1.3.6.1.2.1.43.5.1.1.17.1",

            supplies:
                "1.3.6.1.2.1.43.11.1.1",

            inputs:
                "1.3.6.1.2.1.43.8.2.1",

            alerts:
                "1.3.6.1.2.1.43.18.1.1",

            lifeCount:
                "1.3.6.1.2.1.43.10.2.1.4"

        };

    }

    // --------------------------------------------------
    // Gesamte Printer-MIB auslesen
    // --------------------------------------------------

    async read(session) {

        const [
            general,
            supplies,
            inputs,
            alerts,
            counters
        ] = await Promise.all([

            this.readGeneral(session),

            this.readSupplies(session),

            this.readInputs(session),

            this.readAlerts(session),

            this.readCounters(session)

        ]);

        const status =
            SnmpStatusMapper.printerStatus(
                general.status
            );

        const normalizedAlerts =
            SnmpStatusMapper.alerts(alerts);

        return {

            status,

            online: true,

            busy: status === "PRINTING",

            name: general.name,

            serial: general.serial,

            toner: {
                supplies
            },

            paper: {
                trays: inputs
            },

            alerts: normalizedAlerts,

            counters,

            hasErrors:
                SnmpStatusMapper.isError(
                    status,
                    normalizedAlerts
                ),

            updatedAt: new Date()

        };

    }

    // --------------------------------------------------
    // Allgemeine Druckerinformationen
    // --------------------------------------------------

    async readGeneral(session) {

        const values = await this.client.get(session, [

            this.OID.generalStatus,

            this.OID.printerName,

            this.OID.serialNumber

        ]);

        return {

            status: values[0],

            name: values[1] || "",

            serial: values[2] || ""

        };

    }

    // --------------------------------------------------
    // Verbrauchsmaterial
    // --------------------------------------------------

    async readSupplies(session) {

        const base = this.OID.supplies;

        const columns = await this.readColumns(
            session,
            base,
            [3, 4, 5, 6, 8, 9]
        );

        const result = [];

        for (const [index, row] of Object.entries(columns)) {

            const level = Number(row[9]);
            const capacity = Number(row[8]);

            let percentage = null;

            if (
                Number.isFinite(level) &&
                Number.isFinite(capacity) &&
                level >= 0 &&
                capacity > 0
            ) {

                percentage = Math.max(
                    0,
                    Math.min(
                        100,
                        Math.round(level / capacity * 100)
                    )
                );

            }

            result.push({

                index,

                colorantIndex: row[3],

                class: row[4],

                type: row[5],

                description: row[6] || "Unbekannt",

                maxCapacity: capacity,

                level,

                percentage,

                available:
                    level >= 0
                        ? level > 0
                        : null

            });

        }

        return result;

    }

    // --------------------------------------------------
    // Papierfächer
    // --------------------------------------------------

    async readInputs(session) {

        const base = this.OID.inputs;

        const columns = await this.readColumns(
            session,
            base,
            [6, 8, 9, 18]
        );

        const result = [];

        for (const [index, row] of Object.entries(columns)) {

            const level = Number(row[9]);
            const capacity = Number(row[8]);

            let percentage = null;

            if (
                level >= 0 &&
                capacity > 0
            ) {

                percentage = Math.round(
                    level / capacity * 100
                );

            }

            result.push({

                index,

                status: Number(row[6]),

                maxCapacity: capacity,

                currentLevel: level,

                percentage,

                description:
                    row[18] || `Papierfach ${index}`

            });

        }

        return result;

    }

    // --------------------------------------------------
    // Druckerfehler
    // --------------------------------------------------

    async readAlerts(session) {

        const columns = await this.readColumns(
            session,
            this.OID.alerts,
            [2, 6, 7, 8]
        );

        return Object.values(columns).map(row => ({

            severity: row[2],

            location: row[6],

            code: row[7],

            description: row[8] || ""

        }));

    }

    // --------------------------------------------------
    // Seitenzähler
    // --------------------------------------------------

    async readCounters(session) {

        const values = await this.client.walk(
            session,
            this.OID.lifeCount
        );

        return values.map(item => ({

            oid: item.oid,

            value: Number(item.value)

        }));

    }

    // --------------------------------------------------
    // Tabellen-Spalten auslesen
    // --------------------------------------------------

    async readColumns(session, baseOid, columnNumbers) {

        const result = {};

        for (const column of columnNumbers) {

            const oid = `${baseOid}.${column}`;

            const rows = await this.client.walk(
                session,
                oid
            );

            for (const item of rows) {

                const prefix = `${oid}.`;

                if (!item.oid.startsWith(prefix)) {
                    continue;
                }

                const index = item.oid.substring(
                    prefix.length
                );

                if (!result[index]) {
                    result[index] = {};
                }

                result[index][column] = item.value;

            }

        }

        return result;

    }

}

module.exports = SnmpPrinterMib;