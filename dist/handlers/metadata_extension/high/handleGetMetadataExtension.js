"use strict";
/**
 * GetMetadataExtension Handler - Read ABAP MetadataExtension via AdtClient
 *
 * Uses AdtClient.getMetadataExtension().read() for high-level read operation.
 * Supports both active and inactive versions.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleGetMetadataExtension = handleGetMetadataExtension;
const adtBlock_1 = require("../../../lib/adtBlock");
const clients_1 = require("../../../lib/clients");
const sourceBackend_1 = require("../../../lib/sourceBackend");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'GetMetadataExtension',
    available_in: ['onprem', 'cloud'],
    description: 'Retrieve ABAP metadata extension definition. Supports reading active or inactive version.',
    inputSchema: {
        type: 'object',
        properties: {
            metadata_extension_name: {
                type: 'string',
                description: 'MetadataExtension name (e.g., Z_MY_METADATAEXTENSION).',
            },
            version: {
                type: 'string',
                enum: ['active', 'inactive'],
                description: '"active" (default) or "inactive" (saved, not yet activated).',
                default: 'active',
            },
        },
        required: ['metadata_extension_name'],
    },
};
/**
 * Main handler for GetMetadataExtension MCP tool
 *
 * Uses AdtClient.getMetadataExtension().read() - high-level read operation
 */
async function handleGetMetadataExtension(context, args) {
    const { connection, logger } = context;
    try {
        const { metadata_extension_name, version = 'active' } = args;
        // Validation
        if (!metadata_extension_name) {
            return (0, utils_1.return_error)(new Error('metadata_extension_name is required'));
        }
        if ((0, adtBlock_1.getSourceBackend)() === 'odata') {
            return await (0, sourceBackend_1.odataObjectAnswer)(connection, 'DDLX', 'metadata_extension_name', metadata_extension_name, version, 'metadata_extension_data');
        }
        const client = (0, clients_1.createAdtClient)(connection, logger);
        const metadataExtensionName = metadata_extension_name.toUpperCase();
        logger?.info(`Reading metadata extension ${metadataExtensionName}, version: ${version}`);
        try {
            // Read metadata extension using AdtClient
            const metadataExtensionObject = client.getMetadataExtension();
            const readResult = await metadataExtensionObject.read({ name: metadataExtensionName }, version);
            if (!readResult || !readResult.readResult) {
                throw new Error(`MetadataExtension ${metadataExtensionName} not found`);
            }
            // Extract data from read result
            const metadataExtensionData = typeof readResult.readResult.data === 'string'
                ? readResult.readResult.data
                : JSON.stringify(readResult.readResult.data);
            logger?.info(`✅ GetMetadataExtension completed successfully: ${metadataExtensionName}`);
            return (0, utils_1.return_response)({
                data: JSON.stringify({
                    success: true,
                    metadata_extension_name: metadataExtensionName,
                    version,
                    metadata_extension_data: metadataExtensionData,
                    status: readResult.readResult.status,
                    status_text: readResult.readResult.statusText,
                }, null, 2),
            });
        }
        catch (error) {
            logger?.error(`Error reading metadata extension ${metadataExtensionName}: ${error?.message || error}`);
            // Parse error message
            let errorMessage = `Failed to read metadata extension: ${error.message || String(error)}`;
            if (error.response?.status === 404) {
                errorMessage = `MetadataExtension ${metadataExtensionName} not found.`;
            }
            else if (error.response?.status === 423) {
                errorMessage = `MetadataExtension ${metadataExtensionName} is locked by another user.`;
            }
            return (0, utils_1.return_error)(new Error(errorMessage));
        }
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleGetMetadataExtension.js.map