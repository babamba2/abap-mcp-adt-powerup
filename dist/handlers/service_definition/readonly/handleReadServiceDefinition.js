"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleReadServiceDefinition = handleReadServiceDefinition;
const adtBlock_1 = require("../../../lib/adtBlock");
const clients_1 = require("../../../lib/clients");
const sourceBackend_1 = require("../../../lib/sourceBackend");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'ReadServiceDefinition',
    available_in: ['onprem', 'cloud'],
    description: '[read-only] Read ABAP service definition source code and metadata (package, responsible, description, etc.).',
    inputSchema: {
        type: 'object',
        properties: {
            service_definition_name: {
                type: 'string',
                description: 'Service definition name (e.g., Z_MY_SRVD).',
            },
            version: {
                type: 'string',
                enum: ['active', 'inactive'],
                description: 'Version to read: "active" (default) or "inactive".',
                default: 'active',
            },
        },
        required: ['service_definition_name'],
    },
};
async function handleReadServiceDefinition(context, args) {
    const { connection, logger } = context;
    try {
        const { service_definition_name, version = 'active' } = args;
        if (!service_definition_name)
            return (0, utils_1.return_error)(new Error('service_definition_name is required'));
        if ((0, adtBlock_1.getSourceBackend)() === 'odata') {
            return await (0, sourceBackend_1.odataObjectAnswer)(connection, 'SRVD', 'service_definition_name', service_definition_name, version, 'source_code');
        }
        const client = (0, clients_1.createAdtClient)(connection, logger);
        const serviceDefinitionName = service_definition_name.toUpperCase();
        const obj = client.getServiceDefinition();
        let source_code = null;
        try {
            const readResult = await obj.read({ serviceDefinitionName }, version);
            if (readResult?.readResult?.data) {
                source_code =
                    typeof readResult.readResult.data === 'string'
                        ? readResult.readResult.data
                        : safeStringify(readResult.readResult.data);
            }
        }
        catch (e) {
            logger?.warn(`Could not read source for ${serviceDefinitionName}: ${e?.message}`);
        }
        let metadata = null;
        try {
            const metaResult = await obj.readMetadata({ serviceDefinitionName });
            if (metaResult?.metadataResult?.data) {
                metadata =
                    typeof metaResult.metadataResult.data === 'string'
                        ? metaResult.metadataResult.data
                        : safeStringify(metaResult.metadataResult.data);
            }
        }
        catch (e) {
            logger?.warn(`Could not read metadata for ${serviceDefinitionName}: ${e?.message}`);
        }
        return (0, utils_1.return_response)({
            data: JSON.stringify({
                success: true,
                service_definition_name: serviceDefinitionName,
                version,
                source_code,
                metadata,
            }, null, 2),
        });
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
function safeStringify(data) {
    try {
        return JSON.stringify(data);
    }
    catch {
        return String(data);
    }
}
//# sourceMappingURL=handleReadServiceDefinition.js.map