"use strict";
/**
 * GetView Handler - Read ABAP View via AdtClient
 *
 * Uses AdtClient.getView().read() for high-level read operation.
 * Supports both active and inactive versions.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleGetView = handleGetView;
const adtBlock_1 = require("../../../lib/adtBlock");
const clients_1 = require("../../../lib/clients");
const eccDdicLookup_1 = require("../../../lib/eccDdicLookup");
const sourceBackend_1 = require("../../../lib/sourceBackend");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'GetView',
    available_in: ['onprem', 'cloud', 'legacy'],
    description: 'Retrieve ABAP view definition. Supports reading active or inactive version.',
    inputSchema: {
        type: 'object',
        properties: {
            view_name: {
                type: 'string',
                description: 'View name (e.g., Z_MY_VIEW).',
            },
            version: {
                type: 'string',
                enum: ['active', 'inactive'],
                description: '"active" (default) or "inactive" (saved, not yet activated).',
                default: 'active',
            },
        },
        required: ['view_name'],
    },
};
/**
 * Main handler for GetView MCP tool
 *
 * Uses AdtClient.getView().read() - high-level read operation
 */
async function handleGetView(context, args) {
    const { connection, logger } = context;
    try {
        const { view_name, version = 'active' } = args;
        // Validation
        if (!view_name) {
            return (0, utils_1.return_error)(new Error('view_name is required'));
        }
        if ((0, adtBlock_1.getSourceBackend)() === 'odata') {
            return await (0, sourceBackend_1.odataObjectAnswer)(connection, 'DDLS', 'view_name', view_name, version, 'view_data');
        }
        // ECC: SE11 views have no ADT endpoint. Other names fall through (CDS).
        if ((0, eccDdicLookup_1.isEccSystem)()) {
            const view = await (0, eccDdicLookup_1.readEccDdicView)(connection, view_name, version);
            if (view) {
                return (0, utils_1.return_response)({
                    data: JSON.stringify({
                        success: true,
                        view_name: view_name.toUpperCase(),
                        version,
                        view_data: JSON.stringify(view),
                        note: 'SE11 view: fields and base tables. Join / selection conditions are not included.',
                    }, null, 2),
                });
            }
        }
        const client = (0, clients_1.createAdtClient)(connection, logger);
        const viewName = view_name.toUpperCase();
        logger?.info(`Reading view ${viewName}, version: ${version}`);
        try {
            // Read view using AdtClient
            const viewObject = client.getView();
            const readResult = await viewObject.read({ viewName }, version);
            if (!readResult || !readResult.readResult) {
                throw new Error(`View ${viewName} not found`);
            }
            // Extract data from read result
            const viewData = typeof readResult.readResult.data === 'string'
                ? readResult.readResult.data
                : JSON.stringify(readResult.readResult.data);
            logger?.info(`✅ GetView completed successfully: ${viewName}`);
            return (0, utils_1.return_response)({
                data: JSON.stringify({
                    success: true,
                    view_name: viewName,
                    version,
                    view_data: viewData,
                    status: readResult.readResult.status,
                    status_text: readResult.readResult.statusText,
                }, null, 2),
            });
        }
        catch (error) {
            logger?.error(`Error reading view ${viewName}: ${error?.message || error}`);
            // Parse error message
            let errorMessage = `Failed to read view: ${error.message || String(error)}`;
            if (error.response?.status === 404) {
                errorMessage = `View ${viewName} not found.`;
            }
            else if (error.response?.status === 423) {
                errorMessage = `View ${viewName} is locked by another user.`;
            }
            return (0, utils_1.return_error)(new Error(errorMessage));
        }
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleGetView.js.map