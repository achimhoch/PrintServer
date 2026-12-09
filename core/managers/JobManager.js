"use strict";

const { randomUUID } = require("crypto");

class JobManager {

    constructor(service, eventBus, options = {}) { 

        this.service = service;
        this.eventBus = eventBus;

        this.spoolToJob = options.spoolToJob || this.defaultSpoolToJob.bind(this);
    }

    //---------------------------------------------------------- 
    // Job anlegen
    //----------------------------------------------------------

    async create(job) {

        job.status ??= "QUEUED";
        job.submittedAt ??= new Date();

        const saved =
            await this.service.create(job);

        this.eventBus.publish(
            "jobCreated",
            saved
        );

        return saved;

    }

    //----------------------------------------------------------
    // Job entfernen
    //----------------------------------------------------------

    async remove(id) {

        const job =
            await this.service.get(id);

        if (!job)
            return false;

        await this.service.remove(id);

        this.eventBus.publish(
            "jobRemoved",
            job
        );

        return true;

    }

    //----------------------------------------------------------
    // Job aktualisieren
    //----------------------------------------------------------

    async update(id, values) {

        const job =
            await this.service.update(
                id,
                values
            );

        if (!job)
            return null;

        this.eventBus.publish(
            "jobUpdated",
            job
        );

        return job;

    }

    //----------------------------------------------------------
    // Job starten
    //----------------------------------------------------------

    async start(id) {

        const job =
            await this.service.start(id);

        if (!job)
            return null;

        this.eventBus.publish(
            "jobStarted",
            job
        );

        return job;

    }

    //----------------------------------------------------------
    // Job abschließen
    //----------------------------------------------------------

    async complete(id) {

        const job =
            await this.service.complete(id);

        if (!job)
            return null;

        this.eventBus.publish(
            "jobFinished",
            job
        );

        return job;

    }

    //----------------------------------------------------------
    // Job abbrechen
    //----------------------------------------------------------

    async cancel(id, reason = null) {

        const job =
            await this.service.cancel(
                id,
                reason
            );

        if (!job)
            return null;

        this.eventBus.publish(
            "jobCancelled",
            job
        );

        return job;

    }

    //----------------------------------------------------------
    // Fehler
    //----------------------------------------------------------

    async fail(id, error) {

        const job =
            await this.service.fail(
                id,
                error
            );

        if (!job)
            return null;

        this.eventBus.publish(

            "jobFailed",

            {
                job,
                error
            }

        );

        return job;

    }

    //----------------------------------------------------------
    // Fortschritt
    //----------------------------------------------------------

    async progress(id, progress) {

        const job =
            await this.service.progress(
                id,
                progress
            );

        if (!job)
            return null;

        this.eventBus.publish(

            "jobProgress",

            {
                job,
                progress
            }

        );

        return job;

    }

    //---------------------------------------------------------- 
    // Einzelnen Job
    //----------------------------------------------------------

    async get(id) {

        return this.service.get(id);

    }

    //----------------------------------------------------------
    // Alle Jobs
    //----------------------------------------------------------

    async All() {

        return this.service.all();

    }

    //----------------------------------------------------------
    // Existenz
    //----------------------------------------------------------

    async exists(id) {

        return this.service.exists(id);

    }

    //----------------------------------------------------------
    // Scheduler
    //----------------------------------------------------------

    async nextJob(queueId) {

        return this.service.nextJob(
            queueId
        );

    }

    //----------------------------------------------------------
    // Status
    //----------------------------------------------------------

    async findQueued() {

        return this.service.findQueued();

    }

    async findPrinting() {

        return this.service.findPrinting();

    }

    async findCompleted(limit) {

        return this.service.findCompleted(
            limit
        );

    }

    async findFailed() {

        return this.service.findFailed();

    }

    async findCancelled() {

        return this.service.findCancelled();

    }

    //---------------------------------------------------------- 
    // Suche
    //----------------------------------------------------------

    async findByOwner(owner) {

        return this.service.findByOwner(
            owner
        );

    }

    async findByPrinter(printerId) {

        return this.service.findByPrinter(
            printerId
        );

    }

    async findByQueue(queueId) {

        return this.service.findByQueue(
            queueId
        );

    }

    async createFromSpool(spool) {

        if (!spool) {
            throw new Error("PRINT_SPOOL_MISSING");
        }

        if (!spool.filePath) {
            throw new Error("PRINT_SPOOL_FILE_MISSING");
        }

        if (!spool.queueId === null || spool.queueId === undefined) {
            throw new Error("PRINT_SPOOL_QUEUE_MISSING");
        }

        if (!spool.printerId === null || spool.printerId === undefined) {
            throw new Error("PRINT_SPOOL_PRINTER_MISSING");
        }

        if (!spool.userId === null || spool.userId === undefined) {
            throw new Error("PRINT_SPOOL_USER_MISSING");
        }

        const metadata = spool.metadata || {};

        const document = metadata.fileName || spool.fileName || metadata.document || "PrintApp-Dokument";

        const job = {
            id: randomUUID(),
            name: metadata.name || document,
            document: document,
            owner: String(spool.userId),
            printerId: String(spool.printerId),
            queueId: String(spool.queueId),
            spoolFile: spool.filePath,
            status: "QUEUED",
            priority: metadata.priority ?? 50,
            copies: metadata.copies ?? 1,
            pages: metadata.pages ?? 0,
            printedPages: 0,
            color: metadata.color ?? false,
            duplex: metadata.duplex ?? false,
            media: metadata.media || "A4",
            language: metadata.language || "PDF",
            submittedAt: new Date(),
            options: {
                source: "PrintApp",
                clientId: spool.clientId || null,
                size: spool.size || 0,
                sha256: spool.sha256 || null,
                mimeType: metadata.mimeType || "application/octet-stream"
            }
        };

        return this.create(job);

        /*const job = await this.spoolToJob(spool);

        if (!job) {
            throw new Error("PRINT_SPOOL_JOB_MAPPING_FAILED");
        }

        const saved = await this.create(job);

        return saved;*/

    }

    async defaultSpoolToJob(spool) {

        const metadata = spool.metadata || {};

        return {
            queueId: spool.queueId,
            printerId: spool.printerId || null,
            userId: spool.userId,
            name: metadata.name || metadata.fileName || spool.fileName || "PrintApp-Druckauftrag",
            fileName: spool.fileName || null,
            filePath: spool.filePath,
            mimeType: metadata.mimeType || spool.mimeType || "application/octet-stream",
            size: spool.size || 0,
            sha256: spool.sha256 || null,
            source: "PrintApp",
            status: "QUEUED",
            submittedAt: new Date()
        };
    }

    //----------------------------------------------------------
    // Statistik
    //----------------------------------------------------------

    async stats() {

        return this.service.stats();

    }

}

module.exports = JobManager;