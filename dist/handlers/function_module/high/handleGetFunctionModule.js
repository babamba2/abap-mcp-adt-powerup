"use strict";
/**
 * GetFunctionModule Handler - Read ABAP FunctionModule via AdtClient
 *
 * Uses AdtClient.getFunctionModule().read() for high-level read operation.
 * Supports both active and inactive versions.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleGetFunctionModule = handleGetFunctionModule;
const adtBlock_1 = require("../../../lib/adtBlock");
const clients_1 = require("../../../lib/clients");
const sourceBackend_1 = require("../../../lib/sourceBackend");
const sourceOutput_1 = require("../../../lib/sourceOutput");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'GetFunctionModule',
    available_in: ['onprem', 'cloud', 'legacy'],
    description: 'Retrieve ABAP function module definition. Supports reading active or inactive version.',
    inputSchema: {
        type: 'object',
        properties: {
            function_module_name: {
                type: 'string',
                description: 'FunctionModule name (e.g., Z_MY_FUNCTIONMODULE).',
            },
            function_group_name: {
                type: 'string',
                description: 'FunctionGroup name containing the function module (e.g., Z_MY_FUNCTIONGROUP).',
            },
            version: {
                type: 'string',
                enum: ['active', 'inactive'],
                description: '"active" (default) or "inactive" (saved, not yet activated).',
                default: 'active',
            },
            output: {
                type: 'string',
                enum: ['inline', 'file'],
                description: sourceOutput_1.OUTPUT_PARAM_DESCRIPTION,
                default: 'inline',
            },
        },
        required: ['function_module_name', 'function_group_name'],
    },
};
/**
 * Main handler for GetFunctionModule MCP tool
 *
 * Uses AdtClient.getFunctionModule().read() - high-level read operation
 */
async function handleGetFunctionModule(context, args) {
    const { connection, logger } = context;
    try {
        const { function_module_name, function_group_name, version = 'active', } = args;
        // Validation
        if (!function_module_name || !function_group_name) {
            return (0, utils_1.return_error)(new Error('function_module_name and function_group_name are required'));
        }
        const odata = (0, adtBlock_1.getSourceBackend)() === 'odata';
        const functionModuleName = function_module_name.toUpperCase();
        const functionGroupName = function_group_name.toUpperCase();
        logger?.info(`Reading function module ${functionModuleName} in ${functionGroupName}, version: ${version}`);
        try {
            let readResult;
            if (odata) {
                const read = await (0, sourceBackend_1.readSource)(connection, 'FUNC', functionModuleName, version);
                // ADT answers 404 for a module outside the named group
                const group = read.function_group?.toUpperCase();
                if (group && group !== functionGroupName) {
                    return (0, utils_1.return_error)(new Error(`FunctionModule ${functionModuleName} not found.`));
                }
                readResult = {
                    readResult: { data: read.source, status: 200, statusText: 'OK' },
                };
            }
            else {
                readResult = await (0, clients_1.createAdtClient)(connection, logger)
                    .getFunctionModule()
                    .read({ functionModuleName, functionGroupName }, version);
            }
            if (!readResult || !readResult.readResult) {
                throw new Error(`FunctionModule ${functionModuleName} not found`);
            }
            // Extract data from read result
            let functionModuleData;
            if (typeof readResult.readResult.data === 'string') {
                functionModuleData = readResult.readResult.data;
            }
            else {
                try {
                    functionModuleData = JSON.stringify(readResult.readResult.data);
                }
                catch {
                    // Fallback for circular references (e.g. raw Axios response objects)
                    functionModuleData = String(readResult.readResult.data);
                }
            }
            logger?.info(`✅ GetFunctionModule completed successfully: ${functionModuleName}`);
            if ((0, sourceOutput_1.isFileOutput)(args)) {
                const written = (0, sourceOutput_1.writeSourceFile)((0, sourceOutput_1.sourceFileName)(functionModuleName, 'func', version), functionModuleData);
                return (0, utils_1.return_response)({
                    data: JSON.stringify({
                        success: true,
                        function_module_name: functionModuleName,
                        function_group_name: functionGroupName,
                        version,
                        output: 'file',
                        ...written,
                    }),
                });
            }
            return (0, utils_1.return_response)({
                data: JSON.stringify({
                    success: true,
                    function_module_name: functionModuleName,
                    function_group_name: functionGroupName,
                    version,
                    function_module_data: functionModuleData,
                    status: readResult.readResult.status,
                    status_text: readResult.readResult.statusText,
                }, null, 2),
            });
        }
        catch (error) {
            logger?.error(`Error reading function module ${functionModuleName}: ${error?.message || error}`);
            // Parse error message
            let errorMessage = `Failed to read function module: ${error.message || String(error)}`;
            if (error.response?.status === 404 || (0, sourceBackend_1.isSourceNotFound)(error)) {
                errorMessage = `FunctionModule ${functionModuleName} not found.`;
            }
            else if (error.response?.status === 423) {
                errorMessage = `FunctionModule ${functionModuleName} is locked by another user.`;
            }
            return (0, utils_1.return_error)(new Error(errorMessage));
        }
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleGetFunctionModule.js.map