"use strict";

const { DataTypes, DATE } = require("sequelize");

module.exports = (sequelize) => {

    return sequelize.define(
        "PrinterSnmpConfigs", {
            id: {
                type: DataTypes.INTEGER,
                autoIncrement: true,
                primaryKey: true
            },
            printerId: {
               type: DataTypes.INTEGER,
               allowNull: false,
               unique: true 
            },
            version: {
                type: DataTypes.STRING(4),
                allowNull: false,
                defaultValue: "2c"
            },
            port: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 161
            },
            timeout: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 2000
            },
            retries: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 1
            },
            communityEncrypted: {
                type: DataTypes.TEXT
            },
            username: {
                type: DataTypes.STRING(128)
            },
            securityLevel: {
                type: DataTypes.STRING(20)
            },
            authProtocol: {
                type: DataTypes.STRING(20)
            },
            authKeyEncrypted: {
                type: DataTypes.TEXT
            },
            privProtocol: {
                type: DataTypes.STRING(20)
            },
            privKeyEncrypted: {
                type: DataTypes.TEXT
            },
            context: {
                type: DataTypes.STRING(255)
            },
            enabled: {
                type: DataTypes.BOOLEAN,
                defaultValue: true
            }
        },
        {
            tableName: "printer_snmp_configs",
            timestamps: true
        }
    );
};