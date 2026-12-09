"use strict";

class SnmpStatusMapper {

    // Printer-MIB: prtGeneralPrinterStatus

    static printerStatus(value) {

        const statuses = {

            1: "UNKNOWN",
            2: "UNKNOWN",
            3: "IDLE",
            4: "PRINTING",
            5: "WARMUP"

        };

        return statuses[Number(value)] || "UNKNOWN";

    }

    static alerts(alerts = []) {

        return alerts.map(alert => {

            const severity = Number(alert.severity);

            return {

                severity,

                level:
                    severity === 3
                        ? "CRITICAL"
                        : severity === 4
                            ? "WARNING"
                            : "INFO",

                code: alert.code,

                description: alert.description,

                location: alert.location

            };

        });

    }

    static isError(status, alerts = []) {

        return (
            status === "ERROR" ||
            alerts.some(alert => alert.level === "CRITICAL")
        );

    }

}

module.exports = SnmpStatusMapper;