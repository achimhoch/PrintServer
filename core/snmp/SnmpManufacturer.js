"use strict";

class SnmpManufacturer {

    static vendors = [
        {
            name: "HP",
            enterprise: "1.3.6.1.4.1.11",
            keywords: ["hp", "hewlett-packard", "hewlett packard"]
        },
        {
            name: "Canon",
            enterprise: "1.3.6.1.4.1.1602",
            keywords: ["canon"]
        },
        {
            name: "Epson",
            enterprise: "1.3.6.1.4.1.1248",
            keywords: ["epson", "seiko"]
        },
        {
            name: "Brother",
            enterprise: "1.3.6.1.4.1.2435",
            keywords: ["brother"]
        },
        {
            name: "Kyocera",
            enterprise: "1.3.6.1.4.1.1347",
            keywords: ["kyocera"]
        },
        {
            name: "Lexmark",
            enterprise: "1.3.6.1.4.1.641",
            keywords: ["lexmark"]
        },
        {
            name: "Ricoh",
            enterprise: "1.3.6.1.4.1.367",
            keywords: ["ricoh"]
        },
        {
            name: "Xerox",
            enterprise: "1.3.6.1.4.1.253",
            keywords: ["xerox"]
        }
    ];

    static identify(description = "", objectId = "") {

        const text = String(description).toLowerCase();

        const oid = String(objectId);

        for (const vendor of this.vendors) {

            const enterpriseMatch =
                oid === vendor.enterprise ||
                oid.startsWith(vendor.enterprise + ".");

            const keywordMatch = vendor.keywords.some(
                keyword => text.includes(keyword)
            );

            if (enterpriseMatch || keywordMatch) {

                return {
                    manufacturer: vendor.name,
                    model: String(description).trim()
                };

            }

        }

        return {
            manufacturer: "",
            model: String(description).trim()
        };

    }

}

module.exports = SnmpManufacturer;