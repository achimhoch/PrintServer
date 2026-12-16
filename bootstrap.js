"use strict";

const config = require("config");

//----------------------------------------------------------
// Infrastruktur
//----------------------------------------------------------

const EventBus = require("./core/events/EventBus");
const logger = require("./core/logging/LogManager").getLogger("BootStrap");

//----------------------------------------------------------
// Datenbank
//----------------------------------------------------------

const database = require("./core/database");

//----------------------------------------------------------
// Repositorys
//----------------------------------------------------------

const PrinterRepository = require("./core/repositories/PrinterRepository");
const QueueRepository = require("./core/repositories/QueueRepository");
const JobRepository = require("./core/repositories/JobRepository");
const PrintAppRepository = require("./core/repositories/PrintAppRepository");

//----------------------------------------------------------
// Services
//----------------------------------------------------------

const PrinterService = require("./core/services/PrinterService");
const QueueService = require("./core/services/QueueService");
const JobService = require("./core/services/JobService");
const PrintAppService = require("./core/services/PrintAppService");


//----------------------------------------------------------
// Manager
//----------------------------------------------------------

const PrinterManager = require("./core/managers/PrinterManager"); 
const QueueManager = require("./core/managers/QueueManager");
const JobManager = require("./core/managers/JobManager");
const PrintAppManager = require("./core/managers/PrintAppManager");
const PrintStreamManager = require("./core/printapp/PrintStreamManager");
const PrintStreamHandler = require("./core/printapp/PrintStreamHandler");

const Scheduler = require("./core/managers/Scheduler");
const Monitor = require("./core/monitor/Monitor");
const TelemetryManager = require("./core/telemetry/TelemetryManager");

//----------------------------------------------------------
// Discovery
//----------------------------------------------------------

const Discovery = require("./core/discovery/Discovery");
const ProviderRegistry = require("./core/discovery/ProviderRegistry");

//const MdnsProvider = require("./core/discovery/providers/MdnsProvider");
const IppScanProvider = require("./core/discovery/providers/IppScanProvider");
//const StaticProvider = require("./core/discovery/providers/StaticProvider");
const SnmpProvider = require("./core/discovery/providers/SnmpProvider");

//----------------------------------------------------------
// Driver
//----------------------------------------------------------

const DriverRegistry = require("./core/drivers/DriverRegistry");
const DriverFactory = require("./core/drivers/DriverFactory");

//----------------------------------------------------------
// Web
//----------------------------------------------------------

const ExpressServer = require("./web/ExpressServer");
const SocketServer = require("./web/SocketServer");
const PrintAppRegistry = require("./core/printapp/PrintAppRegistry");
const PrintAppSocketHandler = require("./web/socket/PrintAppSocketHandler");

//------------------------------------------------------------
//Auth
//------------------------------------------------------------

const AuthService = require("./core/auth/AuthService");
const SessionManager = require("./core/auth/SessionManager"); 
const AuthMiddleware = require("./web/pages/middleware/AuthMiddleware");
const AuthController = require("./web/api/controllers/AuthController");

//------------------------------------------------------------


class Bootstrap {

    constructor() {

        this.config = config;

    }

    //---------------------------------------------------------- 

    async initialize() {

        //
        // EventBus
        //

        this.eventBus = new EventBus(); 

        //
        // Datenbank
        //

        await database.connect();

        this.database = database;

        //
        // Repositorys
        //

        this.printerRepository = new PrinterRepository(
            this.database.model("Printer")
        );

        this.queueRepository = new QueueRepository( 
            this.database.model("Queue")
        );

        this.jobRepository = new JobRepository(
            this.database.model("Job")
        );

        this.printAppRepository = new PrintAppRepository(
            this.database.model("PrintAppClient")
        );

        this.telemetryManager = new TelemetryManager({
            database: this.database,
            eventBus: this.eventBus,
            config: {
                ...config.get("telemetry"),
                version: config.get("discovery.snmp.version") || config.get("telemetry.versiom"),
                community: config.get("discovery.snmp.community") || config.get("telemetry.community"),
                v3: config.get("discovery.snmp.v3"),
                encryptionKey: process.env.PRINTSERVER_TELEMETRY_KEY || config.get("telemetry.encryptionKey") || config.get("security.apiKey.key")
            }
        });

        //
        // Services
        //

        this.printerService = new PrinterService(
            this.printerRepository,
            this.eventBus
        );

        this.queueService = new QueueService(
            this.queueRepository
        );

        this.jobService = new JobService(
            this.jobRepository
        );

        this.printAppService = new PrintAppService(
            this.printAppRepository,
            this.eventBus
        );

        //
        // Driver
        //

        this.driverRegistry = new DriverRegistry(this.eventBus); 

        const drivers = DriverFactory.create(

            config.get("drivers")

        );

        for (const driver of drivers) {
            this.driverRegistry.register(driver);  
            logger.info(`Treiber ${driver.name} registriert.`);
        }

        

        await this.driverRegistry.initialize(); 

        //
        // Manager
        //

        this.printerManager = new PrinterManager(

            this.printerService,

            this.driverRegistry,

            this.eventBus

        );

        this.queueManager = new QueueManager(

            this.queueService,

            this.eventBus

        );

        this.jobManager = new JobManager(

            this.jobService,

            this.eventBus

        );

        this.printAppManager = new PrintAppManager(this.printAppService); 

        this.printStreamManager = new PrintStreamManager({
            spoolDirectory: "/var/spool/printserver/printapp",
            maxJobSize: 100 * 1024 * 1024,
            maxChunkSize: 64 * 1024,
            authorizeQueue: async ({ userId, queueId }) => {
                return this.queueManager.canPrint(userId, queueId);
            },
            submitSpool: async spool => {
                return this.jobManager.createFromSpool(spool);
            }
        });
        
        await this.printStreamManager.initialize();

        this.printStreamHandler = new PrintStreamHandler(this.printStreamManager, logger);

        this.printAppRegistry = new PrintAppRegistry(
            this.printAppRepository,
            this.printAppService,
            this.eventBus,
            { timeoutMs: 90000 }
        );

        await this.printAppRegistry.initialize();

        /*this.printAppSocketHandler = new PrintAppSocketHandler(
            this.printAppRegistry,
            this.printAppService,
            this.printStreamHandler
        );*/

      

        //
        // Discovery
        //

        const ippDriver = this.driverRegistry.get("ipp");   
        //console.log(ippDriver);

        this.discovery = new Discovery(

            this.printerManager,

            this.eventBus,

            config.get("discovery")

        );

       

        /*this.discovery.register(

            new MdnsProvider(

                config.get("discovery.mdns")  

            )

        );*/

        this.discovery.register(

            new IppScanProvider(

                config.get("discovery.ipp"), 
                ippDriver 

            )

        );

        /*this.discovery.register(

            new StaticProvider(

                config.get("discovery.static")

            )

        );*/

        this.discovery.register(
            new SnmpProvider(
                config.get("discovery.snmp"),
                {
                    printerRepository: this.printerRepository
                }
            )
        );

         await this.discovery.initialize(); 

        //
        // Monitor
        //

        this.monitor = new Monitor(

            this.printerManager,

            this.eventBus,

            config.get("monitor") 

        );

        //
        // Scheduler
        //

        this.scheduler = new Scheduler(

            this.jobManager,

            this.queueManager,

            this.printerManager,

            this.eventBus,

            config.get("scheduler")

        );

        //
        //Auth
        //

        this.sessionManager = new SessionManager({
            duration: config.get("authentication.session.duration"),
            cookieName: config.get("authentication.session.cookieName")
        }); 

        this.authService = new AuthService({
            sessions: this.sessionManager
        });

        this.authController = new AuthController(this.authService);

        this.authMiddleware = new AuthMiddleware(this.authService);

        //
        // REST
        //

        this.web = new ExpressServer(this);

        await this.web.initialize();

        //
        // Socket.IO
        //

        this.socket = new SocketServer(

            this.web.server,

            this.eventBus,

            config.get("socket"),
            
            this

        );

    }

    //----------------------------------------------------------

    async start() {

        await this.driverRegistry.start();
        logger.info("DriverRegistry gestartet");
        await this.monitor.start();
        logger.info("Monitor gestartet");
        await this.scheduler.start();
        logger.info("Scheduler gestartet");
        await this.web.start();
        logger.info("ExpressServer gestartet");
        this.socket.start();
        logger.info("SocketServer gestartet");
        
        this.eventBus.publish("application.started");

        logger.info("PrintServer 2.0 gestartet.");

        await this.discovery.start();
        //logger.info("Discovery gestartet");

    }

    //----------------------------------------------------------

    async stop() {

        this.eventBus.publish(

            "application.stopping"

        );

        await this.scheduler.stop();

        await this.monitor.stop();

        await this.discovery.stop();

        await this.driverRegistry.stop();

        await this.web.stop();

        await this.socket.stop();

        await this.printAppRegistry.stop();

        await this.database.disconnect();

        this.eventBus.publish(

            "application.stopped"

        );

    }

}

module.exports = Bootstrap;