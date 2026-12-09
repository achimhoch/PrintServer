"use strict";

const { Op } = require("sequelize");

const SequelizeRepository = require("./SequelizeRepository"); 
//const { Printer } = require("../database");
const logger = require("../logging/LogManager").getLogger("PrinterRepository");



class PrinterRepository extends SequelizeRepository {

    constructor(model) {

        super(model);
         //console.log(model); 
    }
    
    //---------------------------------------------------------- 
   
    async findByUuid(uuid) {
        //console.log(uuid);
        if (!uuid)

            return null;

        const entity = await this.model.findOne({

            where: {

                uuid

            }

        });
        //console.log(entity);
        return entity;
    }

    //----------------------------------------------------------

    async findByIp(ip) {

        return this.model.findOne({

            where: {

                ip

            }

        });

    }

    //----------------------------------------------------------

    async findById(id) {

        return this.model.findOne({
            where: {id}
        });
    }

    //----------------------------------------------------------

    async findByUri(uri) {

        return this.model.findOne({

            where: {

                uri

            }

        });

    }

    //----------------------------------------------------------

    /*async create(values) {
        console.log(values);
        return this.model.create(values);

    }*/

    async create(values) {

        const printer = await this.model.create(values);

        return printer;



    }

    //----------------------------------------------------------

    async update(id, values) {

       
            const printer = await this.model.findByPk(id);

            if (!printer)

                return null;

            await printer.update(values);

            return printer;

       

    }
    //----------------------------------------------------------
    async upsertDiscovery(printer) {
        //console.log(printer.status);
        //console.log(statusFields);
        //console.log(printer);
        let entity = null;
       

        if (printer.uuid) {
            entity = await this.findByUuid(printer.uuid); 
            //console.log("uuid: ", entity?.id);
        }

       if (!entity && printer.ip) {
            entity = await this.findByIp(printer.ip);
            //console.log("ip: ", entity?.id);
        }

        if (!entity && printer.uri) {
            entity = await this.findByUri(printer.uri) 
            //console.log("Uri: ", entity?.id);
        }

       /* const discoveredStatus = printer.status ? this.normalizedStatus(printer.status) : PRINTER_STATUS.IDLE;
        //console.log(discoveredStatus);
        const statusFields = this.getStatusFields(discoveredStatus);
        //console.log(statusFields);
        const data = {
            ...printer,
            ...statusFields,
            online: true,
            lastSeen: new Date(),
            lastUpdate: new Date(),
            discovered: true
        };*/

        const existingDiscovery =
            entity.discovery || {};
        //console.log(existingDiscovery);
        const incomingDiscovery =
            printer.discovery || {};

        const providers = [

            ...new Set([

                ...(existingDiscovery.providers || []),

                ...(existingDiscovery.provider
                    ? [existingDiscovery.provider]
                    : []),

                ...(incomingDiscovery.providers || []),

                ...(incomingDiscovery.provider
                    ? [incomingDiscovery.provider]
                    : [])

            ])

        ];

       

        if (entity) {
            //console.log(entity);

            try {
                //await this.update(entity.id, {
                //const result = await entity.update(printer);
                const result = await entity.update({
                    ...printer,
                    discovery: {

                        ...existingDiscovery,

                        ...incomingDiscovery,

                        providers

                    },
                    online: true,
                    lastSeen: new Date(),
                    lastUpdate: new Date() 
        
                });

                //console.log(result);
                logger.info(`Printer ${entity.name} ${printer.uri} updated....`);
                //console.log(entity.toJSON());

                return entity;
            }
            catch (err) {
                logger.error(`${entity.name} update error:`);

                logger.error(err);

                throw err; 
            }
            
        }
        
        try {
            const created = await this.create(printer);
            /*const created = await this.create({
                ...printer,
                lastSeen: new Date(),
                online: true,
                discovered: true
            });*/

            logger.info(`Printer ${printer.name} created.....`);

            return created;
        }
        catch (err) {
            logger.error(`${printer.name} create error:`);
            logger.error(err);
            throw err;
        }
    }
    //----------------------------------------------------------

    async findAll() {

        return this.model.findAll({

            order: [

                ["name", "DESC"]

            ]

        });

    }

    async all() {

        return this.model.findAll({

            order: [

                ["name", "DESC"]

            ]

        });

    }

    //----------------------------------------------------------

    async findOnline() {

        return this.model.findAll({ 

            where: {

                online: true

            },

            order: [

                ["name", "DESC"]

            ]

        });

    }

    //---------------------------------------------------------- 
    async findIdle() {
        return this.model.findAll({
            where: {
                online: true,
                busy: false
            }
        });
    }
    //----------------------------------------------------------
    async findBusy() {
        return this.model.findAll({
            where: {
                online: true,
                busy: true
            }
        });
    }
    //----------------------------------------------------------
    async findOffline() {
        return this.model.findAll({
            where: {
                online: false
            }
        });
    }
    //----------------------------------------------------------async findPrinting() {
    async findPrinting() {
        return this.model.findAll({
            where: {
                 status: "PRINTING"
            }
        });

    }
    //----------------------------------------------------------
    async updateSnmpTelemetry(id, telemetry = {}) {

        const printer = await this.get(id);

        if (!printer) {
            return null;
        }

        const currentDiscovery = printer.discovery || {};

        const discovery = {

            ...currentDiscovery,

            provider: "snmp",

            protocol: "snmp",

            lastSeen: telemetry.lastSeen || new Date(),

            snmp: {

                ...(currentDiscovery.snmp || {}),

                ...(telemetry.snmp || {})

            }

        };

        const values = {

            ...telemetry,

            discovery

        };

        // SNMP-Daten werden innerhalb des JSON-Feldes
        // discovery gespeichert.

        delete values.snmp;

        return this.update(id, values);

    }

    //----------------------------------------------------------
     async statistics() {

        return {

            total: await this.model.count(),

            online: await this.model.count({

                where: {

                    online: true

                }

            }),

            offline: await this.model.count({

                where: {

                    online: false

                }

            }),

            busy: await this.model.count({

                where: {

                    busy: true

                }

            }),

            color: await this.model.count({

                where: {

                    color: true

                }

            }),

            duplex: await this.model.count({
 
                where: {

                    duplex: true

                }

            })

        };

    }
}



module.exports = PrinterRepository;