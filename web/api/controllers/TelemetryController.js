"use strict";
class TelemetryController {
    constructor(bootstrap) { this.telemetry = bootstrap.telemetryManager; }
    async list(req, res) { res.json({ success: true, data: await this.telemetry.list() }); }
    async get(req, res) {
        const data = await this.telemetry.get(req.params.id);
        if (!data) return res.status(404).json({ success: false, message: "Noch keine Telemetriedaten vorhanden" });
        res.json({ success: true, data });
    }
    async field(req, res, field) {
        const data = await this.telemetry.get(req.params.id);
        if (!data) return res.status(404).json({ success: false, message: "Noch keine Telemetriedaten vorhanden" });
        res.json({ success: true, data: data[field] });
    }
    async toner(req, res) { return this.field(req, res, "toner"); }
    async paper(req, res) { return this.field(req, res, "paper"); }
    async status(req, res) { const d = await this.telemetry.get(req.params.id); if (!d) return res.status(404).json({success:false}); res.json({success:true,data:{online:d.online,status:d.status,lastSuccessAt:d.lastSuccessAt,lastAttemptAt:d.lastAttemptAt}}); }
    async errors(req, res) { return this.field(req, res, "alerts"); }
    async poll(req, res) { res.json({ success: true, data: await this.telemetry.poll(req.params.id) }); }
    async getSnmpConfig(req, res) { res.json({ success: true, data: await this.telemetry.getSnmpConfig(req.params.id) }); }
    async putSnmpConfig(req, res) { res.json({ success: true, data: await this.telemetry.saveSnmpConfig(req.params.id, req.body || {}) }); }
}
module.exports = TelemetryController;