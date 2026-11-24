"use strict";

const ApiError = require("../ApiError");

module.exports = (options = {}) => {

    return (req, res, next) => {

        if (!options.enabled) {

            return next();

        }
        const headerName = options.header || "X-API-Key"; 
        const apiKey = req.header(headerName);

        if (!apiKey) {

            return next(

                ApiError.unauthorized( 

                    "Missing API key"

                )

            );

        }

        if (options.clientAuthenication) {
            const clientId = req.header("X-Client-Id");

                if (!clientId) {

                    return next(
                        ApiError.unauthorized("Missing ClientId")
                    );

                }

                const registry = options.registry;

                if (!registry) {

                    throw new Error(
                        "PrintAppRegistry not configured"
                    );

                }

                const client = registry.authenticate(
                    clientId,
                    apiKey
                );

                if (!client) {

                    return next(
                        ApiError.unauthorized(
                            "Invalid API-Key or ClientId"
                        )
                    );

                }

                req.printApp = client;
                req.clientId = clientId;

                return next();

        }

        if (apiKey !== options.apiKey) {

            return next(

                ApiError.unauthorized(

                    "Invalid API key"

                )

            );

        }

        next();

    };

};