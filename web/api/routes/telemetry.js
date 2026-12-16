"use strict";
const ApiRouter = require("../ApiRouter");
const TelemetryController = require("../controllers/TelemetryController");
class TelemetryRoutes {
    constructor(bootstrap) { this.controller = new TelemetryController(bootstrap); this.router = new ApiRouter(this.controller); }
    build() {
        this.router.get("/", this.controller.list.bind(this.controller));
        this.router.get("/snmp/config/:id", this.controller.getSnmpConfig.bind(this.controller));
        this.router.put("/snmp/config/:id", this.controller.putSnmpConfig.bind(this.controller));
        this.router.get("/:id", this.controller.get.bind(this.controller));
        this.router.get("/:id/toner", this.controller.toner.bind(this.controller));
        this.router.get("/:id/paper", this.controller.paper.bind(this.controller));
        this.router.get("/:id/status", this.controller.status.bind(this.controller));
        this.router.get("/:id/errors", this.controller.errors.bind(this.controller));
        this.router.post("/:id/poll", this.controller.poll.bind(this.controller));
        this.router.get("/:id/snmp", this.controller.getSnmpConfig.bind(this.controller));
        this.router.put("/:id/snmp", this.controller.putSnmpConfig.bind(this.controller)); 
        return this.router.build();
    }
}
module.exports = TelemetryRoutes;