"use strict";

const express = require("express");
const http = require("http");
const path = require("path");
const compression = require("compression");
const helmet = require("helmet");
const cors = require("cors");
const config = require("config");
const cookieParser = require('cookie-parser');

const middleware = require("./api/middleware");
const AuthMiddleware = require("./pages/middleware/AuthMiddleware");
const RouterRegistry = require("./RouteRegistry");
//const Pages = require("./pages/router/pages_old");

const logger = require("../core/logging/LogManager").getLogger("ExpressServer");



class ExpressServer {

    constructor(bootstrap) {

        this.bootstrap = bootstrap;

        this.app = express();

        this.server = http.createServer(this.app);

        this.registry = new RouterRegistry(bootstrap);

        this.authMiddleware = new AuthMiddleware(bootstrap.authService);

        this.initialized = false;

        this.started = false;

    }

    //----------------------------------------------------------
    // Initialisieren
    //----------------------------------------------------------

    async initialize() {

        this.configureExpress();

        this.configureMiddleware();

        this.configureRoutes();

        this.configureErrorHandling();

        this.initialized = true;

        logger.info("ExpressServer initialized");

    }

    //----------------------------------------------------------
    // Express konfigurieren
    //----------------------------------------------------------

    configureExpress() {
        const web = config.get("server")

        this.app.disable("x-powered-by");

        this.app.set("trust proxy", web.trustProxy);

        this.app.use(express.json({limit: web.body.jsonLimit}));

        this.app.use(express.urlencoded({extended: web.urlencodedExtended})); 

        this.app.use(cookieParser());

        this.app.use(express.static(path.resolve(config.get("server.public") || "public")));  

        this.app.set("view engine", "ejs");

        this.app.set("views", path.join(__dirname, "views"));

    }

    //---------------------------------------------------------- 
    // Middleware
    //----------------------------------------------------------

    configureMiddleware() {

        const security = config.get("security");
        const web = config.get("server");

        if (security.helmet) {
            this.app.use(helmet());
        }

        if (security.compression) {
            this.app.use(compression());
        }

        if (web.cors.enabled) {
            this.app.use(cors({origin: web.cors.origin, credentials: true}));
        }

        this.app.use(middleware.RequestId());

        this.app.use(middleware.RequestLogger(this.bootstrap.eventBus)); 

        if (security.rateLimit.enabled) {
            this.app.use(middleware.RateLimiter({windowMs: security.rateLimit.windowMs, max: security.rateLimit.max})); 
        }

        if (security.apiKey.enabled) {
            //this.app.use("/app", middleware.Authentication({enabled: true, apiKey: security.apiKey.key, header: security.apiKey.header})); 
            const clientAuth = middleware.Authentication({
                enabled: true,
                clientAuthenication: true,
                registry: this.bootstrap.printAppRegistry
            });

            this.app.use("/app", (req, res, next) => {
                if (req.path === "/register") {
                    return next();
                }

                return clientAuth(req, res, next);
            });
        }

        //this.app.use(this.authMiddleware.authenticate());
        const authenticate = this.authMiddleware.authenticate();

        this.app.use((req, res, next) => {

            if (req.path === "/api" || req.path.startsWith("/api") || req.path === "/app" || req.path.startsWith("/app")) {
                return next();
            }

            return authenticate(req, res, next);

        });

    }

    //----------------------------------------------------------
    // API
    //----------------------------------------------------------

    configureRoutes() {

        /*this.app.get(

            "/",

            (req, res) => {

                res.json({

                    application: "Node Print Server",

                    version: "1.0.0",

                    status: "running"

                });

            }

        );*/

        //------------------------------------------------------
        //API registrieren
        //------------------------------------------------------

        this.registry.register(this.app);

        //------------------------------------------------------
        // Webclient
        //------------------------------------------------------

        //this.app.use(express.static(path.resolve(config.get("server.public") || "public")));  
        //this.app.use("/", Pages);
       

    }

    //----------------------------------------------------------
    // Fehlerbehandlung
    //----------------------------------------------------------

    configureErrorHandling() {

        this.app.use(middleware.NotFound);

        this.app.use(middleware.ErrorHandler);

    }

    //----------------------------------------------------------
    // Start
    //----------------------------------------------------------

    async start() {

        const web = config.get("server");

        return new Promise(resolve => {

            this.server.listen(

                web.port,

                web.host,

                () => {

                    logger.info(

                        `ExpressServer listening on http://${web.host}:${web.port}`

                    );

                    resolve();

                }

            );

        });

    }

    //----------------------------------------------------------
    // Stop
    //----------------------------------------------------------

    async stop() {
        logger.info("ExpressServer stopped");
        return new Promise(resolve => {

            this.server.close(resolve);

        });
       
    }

}

module.exports = ExpressServer;