"use strict";

class QueueManager {

    constructor(service, eventBus = null, options = {}) {

        if (!service) {
            throw new Error("QueueManager: QueueService fehlt");
        }

        this.service = service;
        this.eventBus = eventBus;
        this.options = options;

    }

    // ---------------------------------------------------------
    // Hilfsfunktionen
    // ---------------------------------------------------------

    toPlain(queue) {

        if (!queue) {
            return null;
        }

        return typeof queue.get === "function"
            ? queue.get({ plain: true })
            : queue;

    }

    getRepository() {

        if (!this.service.repository) {
            throw new Error("QueueService besitzt kein Repository");
        }

        return this.service.repository;

    }

    getQueueModel() {

        return this.getRepository().model;

    }

    getModels() {

        return this.getRepository().models;

    }

    async publish(event, payload) {

        if (!this.eventBus) {
            return;
        }

        if (typeof this.eventBus.publish === "function") {
            await this.eventBus.publish(event, payload);
            return;
        }

        if (typeof this.eventBus.emit === "function") {
            this.eventBus.emit(event, payload);
        }

    }

    // ---------------------------------------------------------
    // Queue erstellen
    // ---------------------------------------------------------

    async create(data = {}) {

        if (!data.name) {
            throw new Error("Queue-Name fehlt");
        }

        const printerIds = Array.isArray(data.printerIds)
            ? data.printerIds
            : [];

        const queueData = { ...data };

        delete queueData.printerIds;

        const queue = await this.service.create(queueData);

        if (!queue) {
            throw new Error("Queue konnte nicht erstellt werden");
        }

        // Druckerzuordnungen herstellen.

        for (const printerId of printerIds) {

            await this.addPrinter(queue.id, printerId);

        }

        const result = await this.getWithPrinters(queue.id);

        await this.publish("queue:created", result);

        return result;

    }

    // ---------------------------------------------------------
    // Queue aktualisieren
    // ---------------------------------------------------------

    async update(id, data = {}) {

        const printerIds = data.printerIds;

        const queueData = { ...data };

        delete queueData.printerIds;

        const queue = await this.service.update(id, queueData);

        if (!queue) {
            throw new Error("Queue nicht gefunden");
        }

        // Druckerzuordnungen ersetzen, falls angegeben.

        if (Array.isArray(printerIds)) {

            const current = await this.getWithPrinters(id);

            for (const printer of current.printers || []) {

                await this.removePrinter(id, printer.id);

            }

            for (const printerId of printerIds) {

                await this.addPrinter(id, printerId);

            }

        }

        const result = await this.getWithPrinters(id);

        await this.publish("queue:updated", result);

        return result;

    }

    // ---------------------------------------------------------
    // Queue löschen
    // ---------------------------------------------------------

    async remove(id) {

        const queue = await this.getWithPrinters(id);

        if (!queue) {
            return false;
        }

        // Zuordnungen vor dem Löschen entfernen.

        for (const printer of queue.printers || []) {

            await this.removePrinter(id, printer.id);

        }

        const result = await this.service.remove(id);

        await this.publish("queue:removed", {
            id
        });

        return result;

    }

    // ---------------------------------------------------------
    // Queue anhand ID laden
    // ---------------------------------------------------------

    async get(id) {

        return this.service.get(id);

    }

    async getWithPrinters(queueId) {

        const repository = this.getRepository();

        if (typeof repository.findWithPrinters === "function") {

            const queue = await repository.findWithPrinters(queueId);

            return this.toPlain(queue);

        }

        const Queue = this.getQueueModel();
        const models = this.getModels();

        if (!models?.Printer) {
            throw new Error("Printer-Modell fehlt im Repository");
        }

        const queue = await Queue.findByPk(queueId, {

            include: [{
                model: models.Printer,
                as: "printers",
                through: {
                    attributes: []
                }
            }]

        });

        return this.toPlain(queue);

    }

    // ---------------------------------------------------------
    // Alle Queues
    // ---------------------------------------------------------

    async all(options = {}) {

        return this.service.all
            ? this.service.all(options)
            : this.service.getAll(options);

    }

    // Kompatibilität mit bisherigem Aufruf

    async All(options = {}) {

        return this.all(options);

    }

    // ---------------------------------------------------------
    // Benutzer-Queue laden
    // ---------------------------------------------------------

    async getUserQueueWithPrinters(userId) {

        if (!userId) {
            throw new Error("UserId fehlt");
        }

        const repository = this.getRepository();

        let queue;

        if (typeof repository.findByUserWithPrinters === "function") {

            queue = await repository.findByUserWithPrinters(
                String(userId)
            );

        } else {

            const Queue = this.getQueueModel();
            const models = this.getModels();

            if (!models?.Printer) {
                throw new Error("Printer-Modell fehlt im Repository");
            }

            queue = await Queue.findOne({

                where: {
                    userId: String(userId)
                },

                include: [{
                    model: models.Printer,
                    as: "printers",
                    through: {
                        attributes: []
                    }
                }]

            });

        }

        if (!queue) {
            throw new Error(
                `Keine Queue für Benutzer ${userId} gefunden`
            );
        }

        return this.toPlain(queue);

    }

    // ---------------------------------------------------------
    // Prüfen, ob Benutzer einer Queue zugeordnet ist
    // ---------------------------------------------------------

    async isUserAssigned(userId, queueId) {

        if (!userId || !queueId) {
            return false;
        }

        const queue = await this.service.get(queueId);

        if (!queue) {
            return false;
        }

        const data = this.toPlain(queue);

        return String(data.userId) === String(userId);

    }

    // ---------------------------------------------------------
    // Prüfen, ob Benutzer drucken darf
    // ---------------------------------------------------------

    async canPrint(userId, queueId) {

        if (!await this.isUserAssigned(userId, queueId)) {
            return false;
        }

        const queue = this.toPlain(
            await this.service.get(queueId)
        );

        if (!queue) {
            return false;
        }

        if (queue.enabled !== true) {
            return false;
        }

        if (queue.paused === true) {
            return false;
        }

        if (queue.status === "PAUSED") {
            return false;
        }

        return true;

    }

    // ---------------------------------------------------------
    // Prüfen, ob Drucker zur Benutzer-Queue gehört
    // ---------------------------------------------------------

    async canPrintToPrinter(userId, printerId) {

        if (!userId || !printerId) {
            return false;
        }

        let queue;

        try {

            queue = await this.getUserQueueWithPrinters(userId);

        } catch (_) {

            return false;

        }

        if (!this.isQueueAvailable(queue)) {
            return false;
        }

        const printer = (queue.printers || []).find(item => {

            return String(item.id) === String(printerId);

        });

        if (!printer) {
            return false;
        }

        if (printer.enabled === false) {
            return false;
        }

        return true;

    }

    // ---------------------------------------------------------
    // Druckberechtigung für PrintStreamManager
    // ---------------------------------------------------------

    async authorizePrinter(userId, printerId) {

        if (!userId || !printerId) {
            throw new Error("Benutzer oder Drucker fehlt");
        }

        const queue = await this.getUserQueueWithPrinters(userId);

        if (!this.isQueueAvailable(queue)) {
            throw new Error("Queue ist nicht verfügbar");
        }

        const printer = (queue.printers || []).find(item => {

            return String(item.id) === String(printerId);

        });

        if (!printer) {
            throw new Error(
                "Drucker ist der Benutzer-Queue nicht zugeordnet"
            );
        }

        if (printer.enabled === false) {
            throw new Error("Drucker ist deaktiviert");
        }

        return {

            queueId: queue.id,

            printerId: printer.id,

            userId: String(userId)

        };

    }

    // ---------------------------------------------------------
    // Queue-Verfügbarkeit
    // ---------------------------------------------------------

    isQueueAvailable(queue) {

        if (!queue) {
            return false;
        }

        if (queue.enabled !== true) {
            return false;
        }

        if (queue.paused === true) {
            return false;
        }

        if (queue.status === "PAUSED") {
            return false;
        }

        return true;

    }

    // ---------------------------------------------------------
    // Drucker einer Queue hinzufügen
    // ---------------------------------------------------------

    async addPrinter(queueId, printerId) {

        if (!queueId || !printerId) {
            throw new Error("Queue-ID oder Printer-ID fehlt");
        }

        const repository = this.getRepository();

        if (typeof repository.addPrinter !== "function") {
            throw new Error(
                "QueueRepository.addPrinter() fehlt"
            );
        }

        const queue = await repository.addPrinter(
            queueId,
            printerId
        );

        const result = this.toPlain(queue);

        await this.publish("queue:printer-added", {
            queueId,
            printerId
        });

        return result;

    }

    // ---------------------------------------------------------
    // Drucker aus einer Queue entfernen
    // ---------------------------------------------------------

    async removePrinter(queueId, printerId) {

        if (!queueId || !printerId) {
            throw new Error("Queue-ID oder Printer-ID fehlt");
        }

        const repository = this.getRepository();

        if (typeof repository.removePrinter !== "function") {
            throw new Error(
                "QueueRepository.removePrinter() fehlt"
            );
        }

        const queue = await repository.removePrinter(
            queueId,
            printerId
        );

        await this.publish("queue:printer-removed", {
            queueId,
            printerId
        });

        return this.toPlain(queue);

    }

    // ---------------------------------------------------------
    // Queue pausieren
    // ---------------------------------------------------------

    async pause(id) {

        const queue = await this.service.update(id, {
            paused: true,
            status: "PAUSED"
        });

        await this.publish("queue:paused", {
            queueId: id
        });

        return queue;

    }

    // ---------------------------------------------------------
    // Queue fortsetzen
    // ---------------------------------------------------------

    async resume(id) {

        const queue = await this.service.update(id, {
            paused: false,
            status: "READY"
        });

        await this.publish("queue:resumed", {
            queueId: id
        });

        return queue;

    }

    // ---------------------------------------------------------
    // Queue aktivieren
    // ---------------------------------------------------------

    async enable(id) {

        const queue = await this.service.update(id, {
            enabled: true
        });

        await this.publish("queue:enabled", {
            queueId: id
        });

        return queue;

    }

    // ---------------------------------------------------------
    // Queue deaktivieren
    // ---------------------------------------------------------

    async disable(id) {

        const queue = await this.service.update(id, {
            enabled: false
        });

        await this.publish("queue:disabled", {
            queueId: id
        });

        return queue;

    }

    // ---------------------------------------------------------
    // Queue-Status setzen
    // ---------------------------------------------------------

    async setStatus(id, status) {

        const allowed = [
            "READY",
            "PAUSED",
            "PROCESSING",
            "ERROR",
            "DISABLED"
        ];

        if (!allowed.includes(status)) {
            throw new Error(`Ungültiger Queue-Status: ${status}`);
        }

        const queue = await this.service.update(id, {
            status
        });

        await this.publish("queue:status-changed", {
            queueId: id,
            status
        });

        return queue;

    }

    // ---------------------------------------------------------
    // Aktiven Job setzen
    // ---------------------------------------------------------

    async setActiveJob(id, jobId) {

        return this.service.update(id, {
            activeJobId: jobId,
            processing: Boolean(jobId),
            status: jobId ? "PROCESSING" : "READY",
            lastJobStarted: jobId ? new Date() : undefined
        });

    }

    // ---------------------------------------------------------
    // Aktiven Job entfernen
    // ---------------------------------------------------------

    async clearActiveJob(id) {

        return this.service.update(id, {
            activeJobId: null,
            processing: false,
            status: "READY",
            lastJobFinished: new Date()
        });

    }

    // ---------------------------------------------------------
    // Queue-Abfragen
    // ---------------------------------------------------------

    async findByName(name) {

        return this.service.findByName(name);

    }

    async findByStatus(status) {

        return this.service.findByStatus(status);

    }

    async findEnabled() {

        return this.service.findEnabled();

    }

    async findDisabled() {

        return this.service.findDisabled();

    }

    async findPaused() {

        return this.service.findPaused();

    }

    async findProcessing() {

        return this.service.findProcessing();

    }

    async findIdle() {

        return this.service.findIdle();

    }

    async findByPrinter(printerId) {

        const repository = this.getRepository();

        if (typeof repository.findByPrinter === "function") {
            return repository.findByPrinter(printerId);
        }

        throw new Error("QueueRepository.findByPrinter() fehlt"); 

    }

    // ---------------------------------------------------------
    // Statistiken
    // ---------------------------------------------------------

    async stats() {

        return this.service.stats();

    }

}

module.exports = QueueManager;