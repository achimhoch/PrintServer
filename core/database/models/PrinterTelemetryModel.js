"use strict";

const { DataTypes, DATE } = require("sequelize");

module.exports = (sequelize) => {

    return sequelize.define(
        "PrinterTelemetry", {

            id: {
                type: DataTypes.INTEGER,
                autoIncrement: true,
                primaryKey: true,
            },
            printerId: {
                type: DataTypes.INTEGER,
                allowNull: false,
                unique: true
            },
            online: {
                type: DataTypes.BOOLEAN,
                defaultValue: false
            },
            status: {
                type: DataTypes.STRING(40),
                defaultValue: "UNKNOWN"
            },
            toner: {
                type: DataTypes.JSON
            },
            paper: {
                type: DataTypes.JSON
            },
            alerts: {
                type: DataTypes.JSON
            },
            counters: {
                type: DataTypes.JSON
            },
            hasErrors: {
                type: DataTypes.BOOLEAN,
                defaultValue: false
            },
            lastSuccessAt: {
                type: DataTypes.DATE
            },
            lastAttemptAt: {
                type: DataTypes.DATE
            },
            lastError: {
                type: DataTypes.STRING(1000)
            }
        },
        {
            tablename: "printer_telemetry",
            timestamps: true
        }
    );
};