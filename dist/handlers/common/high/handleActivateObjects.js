"use strict";
/**
 * ActivateObjects — High-level mass activation for a set of ABAP objects.
 *
 * Hits `/sap/bc/adt/activation/runs` exactly once for the entire batch,
 * regardless of object count. Designed for scenarios where objects carry
 * cyclic references (e.g. 5 includes referencing each other's TYPES/FORMs)
 * that cannot be activated one-by-one because each individual activation
 * would fail on unresolved references to still-inactive siblings.
 *
 * Falls back to the legacy sync `/sap/bc/adt/activation` endpoint on
 * NetWeaver systems where `/runs` is unavailable.
 *
 * This is additive — the existing `ActivateObjectLow` and per-handler
 * inline activation paths are untouched.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleActivateObjects = handleActivateObjects;
const adtBlock_1 = require("../../../lib/adtBlock");
const cdsWrite_1 = require("../../../lib/cdsWrite");
const localGroupActivation_1 = require("../../../lib/localGroupActivation");
const sourceWrite_1 = require("../../../lib/sourceWrite");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'ActivateObjects',
    available_in: ['onprem', 'cloud', 'legacy'],
    description: '[high-level] Activate a set of ABAP objects in a single call. Uses the ADT mass-activation endpoint (/sap/bc/adt/activation/runs) so cyclic references between siblings (e.g. main program + multiple cross-referencing includes) resolve in one compilation scope. Returns per-object status, errors, warnings. Falls back to /sap/bc/adt/activation on legacy systems.',
    inputSchema: {
        type: 'object',
        properties: {
            objects: {
                type: 'array',
                minItems: 1,
                description: 'Objects to activate in one batch. Supply either explicit uri, or name+type (and parent_name for FUGR/FF, FUGR/I).',
                items: {
                    type: 'object',
                    properties: {
                        name: {
                            type: 'string',
                            description: 'Object name (will be uppercased).',
                        },
                        type: {
                            type: 'string',
                            description: "ADT object type code, e.g. 'PROG/P' (program), 'PROG/I' (include), 'CLAS/OC' (class), 'FUGR/FF' (function module).",
                        },
                        uri: {
                            type: 'string',
                            description: 'Explicit ADT URI. When provided, overrides name-based URI resolution.',
                        },
                        parent_name: {
                            type: 'string',
                            description: 'Parent name — required for FUGR/FF (function group) and FUGR/I (function-group include).',
                        },
                    },
                    required: ['name'],
                },
            },
            transport_request: {
                type: 'string',
                description: 'SAP_SOURCE_BACKEND=odata only, CDS / RAP objects outside $ packages: the request that holds them.',
            },
            preaudit: {
                type: 'boolean',
                description: 'Request pre-audit before activation. Default true.',
            },
            run_timeout_ms: {
                type: 'number',
                description: 'Max time to wait for the activation run to finish (runs endpoint only). Default 120000.',
            },
        },
        required: ['objects'],
    },
};
const ODATA_ACTIVATION_TYPES = {
    'PROG/P': 'PROG',
    PROG: 'PROG',
    'PROG/I': 'INCL',
    INCL: 'INCL',
    'FUGR/FF': 'FUNC',
    'FUGR/I': 'INCL',
    FUNC: 'FUNC',
};
/** SAP_SOURCE_BACKEND=odata: one activation for programs, includes and FMs. */
async function activateOverOData(context, objects, transport) {
    const kinds = objects.map((o) => cdsWrite_1.ODATA_CDS_TYPES[(o.type ?? '').trim().toUpperCase()]);
    if (kinds.some(Boolean)) {
        if (!kinds.every(Boolean) || objects.some((o) => !o.name)) {
            throw new Error('SAP_SOURCE_BACKEND=odata: activate CDS / RAP objects (by name and type) in their own call, apart from programs, includes and function modules. Nothing activated.');
        }
        const cds = objects.map((o, i) => ({
            type: kinds[i],
            name: o.name.toUpperCase(),
        }));
        const { result } = await (0, cdsWrite_1.activateCds)(context.connection, cds, transport);
        return (0, utils_1.return_response)({
            data: JSON.stringify({
                success: true,
                endpoint: 'odata',
                objects_count: cds.length,
                objects: cds.map((t) => ({ ...t, status: 'activated' })),
                warnings: result.warnings.length ? result.warnings : undefined,
            }, null, 2),
            status: 200,
            statusText: 'OK',
            headers: {},
            config: {},
        });
    }
    const targets = objects.map((o) => {
        const type = ODATA_ACTIVATION_TYPES[(o.type ?? '').trim().toUpperCase()];
        if (!type || !o.name) {
            throw new Error(`SAP_SOURCE_BACKEND=odata activates programs, includes and function modules by name and type (got ${o.type || 'no type'} ${o.name || o.uri}). Nothing activated.`);
        }
        return { type, name: o.name.toUpperCase() };
    });
    const { message } = await (0, sourceWrite_1.activateViaOData)(context.connection, targets);
    return (0, utils_1.return_response)({
        data: JSON.stringify({
            success: true,
            endpoint: 'odata',
            objects_count: targets.length,
            objects: targets.map((t) => ({ ...t, status: 'activated' })),
            message,
        }, null, 2),
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
    });
}
async function handleActivateObjects(context, args) {
    const { connection, logger } = context;
    try {
        if (!args?.objects ||
            !Array.isArray(args.objects) ||
            args.objects.length === 0) {
            return (0, utils_1.return_error)(new Error('Missing required parameter: objects (must be a non-empty array)'));
        }
        for (const obj of args.objects) {
            if (!obj?.name && !obj?.uri) {
                return (0, utils_1.return_error)(new Error('Each object must carry at least "name" (or "uri")'));
            }
        }
        if ((0, adtBlock_1.getSourceBackend)() === 'odata') {
            return await activateOverOData(context, args.objects, args.transport_request);
        }
        const inputs = args.objects.map((o) => ({
            name: o.name,
            type: o.type ?? '',
            uri: o.uri,
            parent_name: o.parent_name,
        }));
        logger?.info(`ActivateObjects: ${inputs.length} object(s) → /sap/bc/adt/activation/runs`);
        const result = await (0, localGroupActivation_1.activateObjectsLocal)(connection, inputs, {
            preauditRequested: args.preaudit !== false,
            runTimeoutMs: args.run_timeout_ms,
        });
        const failed = result.objects.filter((o) => o.status === 'failed').length;
        const summary = {
            success: result.success,
            endpoint: result.endpoint,
            run_id: result.run_id,
            activated: result.activated,
            checked: result.checked,
            generated: result.generated,
            objects_count: result.objects.length,
            failed_count: failed,
            objects: result.objects,
            errors: result.errors,
            warnings: result.warnings,
            ...(result.notes ? { notes: result.notes } : {}),
            message: result.success
                ? `Activated ${result.objects.length} object(s) via ${result.endpoint} endpoint`
                : `Activation finished with ${result.errors.length} error(s) across ${failed} object(s)`,
        };
        return (0, utils_1.return_response)({
            data: JSON.stringify(summary, null, 2),
            status: 200,
            statusText: 'OK',
            headers: {},
            config: {},
        });
    }
    catch (error) {
        // Keep SAP's response body: a bare "status code 500/403" hides why
        // activation failed (e.g. object locked by another session).
        const status = error?.response?.status;
        const message = `${status ? `[${status}] ` : ''}${(0, utils_1.extractAdtErrorMessage)(error, error?.message || String(error))}`;
        logger?.error(`ActivateObjects failed: ${message}`);
        return (0, utils_1.return_error)(new Error(`ActivateObjects failed: ${message}`));
    }
}
//# sourceMappingURL=handleActivateObjects.js.map