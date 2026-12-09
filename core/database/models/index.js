"use strict";

const PrinterModel = require("./PrinterModel"); 
const QueueModel = require("./QueueModel");
const JobModel = require("./JobModel");
const UserModel = require("./UserModel");
const QueuePrinterModel = require("./QueuePrinterModel");
const PrintAppClientModel = require("./PrintAppClientModel");
;

module.exports = function initModels(sequelize) { 

    const Printer = PrinterModel(sequelize);
    const Queue = QueueModel(sequelize);
    const Job = JobModel(sequelize);
    const Users = UserModel(sequelize);
    const QueuePrinter = QueuePrinterModel(sequelize);
    const PrintAppClient = PrintAppClientModel(sequelize);

    //
    // Beziehungen
    //

    // ---------------------------------------------------------
    // Queue <-> Printer
    // Many-to-Many über QueuePrinter
    // ---------------------------------------------------------

    Queue.belongsToMany(Printer, {

        through: QueuePrinter,

        foreignKey: "queueId",

        otherKey: "printerId",

        as: "printers"

    });


    Printer.belongsToMany(Queue, {

        through: QueuePrinter,

        foreignKey: "printerId",

        otherKey: "queueId",

        as: "queues"

    });


    // ---------------------------------------------------------
    // QueuePrinter -> Queue
    // ---------------------------------------------------------

    QueuePrinter.belongsTo(Queue, {

        foreignKey: "queueId",

        as: "queue"

    });


    Queue.hasMany(QueuePrinter, {

        foreignKey: "queueId",

        as: "printerAssignments"

    });


    // ---------------------------------------------------------
    // QueuePrinter -> Printer
    // ---------------------------------------------------------

    QueuePrinter.belongsTo(Printer, {

        foreignKey: "printerId",

        as: "printer"

    });


    Printer.hasMany(QueuePrinter, {

        foreignKey: "printerId",

        as: "queueAssignments"

    });


    // ---------------------------------------------------------
    // Queue -> Job
    // ---------------------------------------------------------

    Queue.hasMany(Job, {

        foreignKey: "queueId",

        as: "jobs"

    });


    Job.belongsTo(Queue, {

        foreignKey: "queueId",

        as: "queue"

    });


    // ---------------------------------------------------------
    // Printer -> Job
    // ---------------------------------------------------------

    Printer.hasMany(Job, {

        foreignKey: "printerId",

        as: "jobs"

    });


    Job.belongsTo(Printer, {

        foreignKey: "printerId",

        as: "printer"

    });

    return {

        sequelize,

        Printer,

        Queue,

        Job,

        Users,

        QueuePrinter,

        PrintAppClient

    };
}

