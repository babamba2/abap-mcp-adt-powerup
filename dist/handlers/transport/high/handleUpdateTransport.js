"use strict";
/**
 * UpdateTransport Handler - record objects on a transport request and change its
 * description / target / owner through ZMCP_ADT_UTILS (dispatcher action CTS_MANAGE).
 *
 * ADT has no change API for requests on BASIS < 7.50, so this tool always takes the RFC route.
 * Own, modifiable requests only (not tasks). No release, no delete.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleUpdateTransport = handleUpdateTransport;
const rfcBackend_1 = require("../../../lib/rfcBackend");
const utils_1 = require("../../../lib/utils");
const ctsRfc_1 = require("../ctsRfc");
exports.TOOL_DEFINITION = {
    name: 'UpdateTransport',
    available_in: ['onprem'],
    description: 'Change one of your own modifiable transport requests on a system whose ADT cannot (BASIS < 7.50): ' +
        'record objects on it (add_objects) and/or change its description, target or owner. ' +
        'Needs the ZMCP_ADT_UTILS helper ZMCP_CTS_MANAGE. Development systems only; never releases or deletes.',
    inputSchema: {
        type: 'object',
        properties: {
            transport_request: {
                type: 'string',
                description: 'Request number (not a task), e.g. HKDK900123',
            },
            add_objects: {
                type: 'array',
                description: 'Customer objects (Z / Y) to record on the request, at most 50. pgmid defaults to R3TR.',
                items: {
                    type: 'object',
                    properties: {
                        pgmid: { type: 'string', description: 'R3TR (default) or LIMU' },
                        object: { type: 'string', description: "Object type, e.g. 'PROG'" },
                        obj_name: { type: 'string', description: 'Object name' },
                    },
                    required: ['object', 'obj_name'],
                },
            },
            description: {
                type: 'string',
                description: 'New description (at most 60 characters)',
            },
            target_system: {
                type: 'string',
                description: "New target (SID, SID.nnn or /GROUP/). 'LOCAL' or '-' clears it. Left out: unchanged.",
            },
            owner: {
                type: 'string',
                description: 'New owner (SAP user). Applied last: afterwards the request is no longer yours.',
            },
        },
        required: ['transport_request'],
    },
};
async function callCts(context, params) {
    try {
        const resp = await (0, rfcBackend_1.callDispatch)(context.connection, ctsRfc_1.CTS_MANAGE_ACTION, params);
        return {
            result: resp?.result && typeof resp.result === 'object' ? resp.result : {},
            message: resp?.message ?? '',
        };
    }
    catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if ((0, ctsRfc_1.isCtsManageMissing)(msg))
            throw new Error(`${ctsRfc_1.CTS_MANAGE_INSTALL_HINT} (SAP said: ${msg})`);
        throw error;
    }
}
async function handleUpdateTransport(context, args) {
    const { logger } = context;
    try {
        if (!args?.transport_request?.trim()) {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'transport_request is required');
        }
        const wantsChange = !!args.description?.trim() ||
            !!args.target_system?.trim() ||
            !!args.owner?.trim();
        const wantsObjects = !!args.add_objects?.length;
        if (!wantsChange && !wantsObjects) {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'nothing to do: give add_objects and/or description / target_system / owner');
        }
        // Objects first: the owner change (inside CHANGE) hands the request away.
        const steps = [];
        if (wantsObjects) {
            const r = await callCts(context, (0, ctsRfc_1.ctsAddObjectParams)(args.transport_request, args.add_objects ?? []));
            steps.push({ step: 'add_objects', ...r });
        }
        if (wantsChange) {
            const r = await callCts(context, (0, ctsRfc_1.ctsChangeParams)({
                request: args.transport_request,
                description: args.description,
                target_system: args.target_system,
                owner: args.owner,
            }));
            steps.push({ step: 'change', ...r });
        }
        const last = steps[steps.length - 1];
        logger?.info(`UpdateTransport ${args.transport_request}: ${steps.map((s) => s.step).join(' + ')}`);
        return (0, utils_1.return_response)({
            data: JSON.stringify({
                success: true,
                transport_request: last.result.request ?? args.transport_request,
                description: last.result.description,
                target_system: last.result.target,
                owner: last.result.owner,
                status: last.result.status,
                added_objects: steps.flatMap((s) => s.result.added ?? []),
                changed: steps.flatMap((s) => s.result.changed ?? []),
                route: 'zmcp_adt_utils',
                message: steps.map((s) => s.message).join(' | '),
            }, null, 2),
            status: 200,
            statusText: 'OK',
            headers: {},
            config: {},
        });
    }
    catch (error) {
        if (error instanceof utils_1.McpError)
            throw error;
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleUpdateTransport.js.map