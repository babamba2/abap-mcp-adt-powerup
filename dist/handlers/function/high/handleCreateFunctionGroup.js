"use strict";
/**
 * CreateFunctionGroup Handler - ABAP Function Group Creation via ADT API
 *
 * Uses FunctionGroupBuilder from @babamba2/mcp-abap-adt-clients for all operations.
 * Session and lock management handled internally by builder.
 *
 * Workflow: validate -> create -> (activate)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleCreateFunctionGroup = handleCreateFunctionGroup;
const clients_1 = require("../../../lib/clients");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'CreateFunctionGroup',
    available_in: ['onprem', 'cloud', 'legacy'],
    description: 'Create a new ABAP function group in SAP system. Function groups serve as containers for function modules. Uses stateful session for proper lock management.',
    inputSchema: {
        type: 'object',
        properties: {
            function_group_name: {
                type: 'string',
                description: 'Function group name (e.g., ZTEST_FG_001). Must follow SAP naming conventions (start with Z or Y, max 26 chars).',
            },
            description: {
                type: 'string',
                description: 'Function group description. If not provided, function_group_name will be used.',
            },
            package_name: {
                type: 'string',
                description: 'Package name (e.g., ZOK_LAB, $TMP for local objects)',
            },
            transport_request: {
                type: 'string',
                description: 'Transport request. Required for transportable packages.',
            },
            activate: {
                type: 'boolean',
                description: 'Activate function group after creation. Default: true. Set to false for batch operations.',
            },
        },
        required: ['function_group_name', 'package_name'],
    },
};
/**
 * Main handler for CreateFunctionGroup MCP tool
 *
 * Uses FunctionGroupBuilder from @babamba2/mcp-abap-adt-clients for all operations
 * Session and lock management handled internally by builder
 */
async function handleCreateFunctionGroup(context, args) {
    const { connection, logger } = context;
    try {
        // Validate required parameters
        if (!args?.function_group_name) {
            return (0, utils_1.return_error)(new Error('function_group_name is required'));
        }
        if (!args?.package_name) {
            return (0, utils_1.return_error)(new Error('package_name is required'));
        }
        const typedArgs = args;
        // Get connection from session context (set by ProtocolHandler)
        // Connection is managed and cached per session, with proper token refresh via AuthBroker
        const functionGroupName = typedArgs.function_group_name.toUpperCase();
        logger?.info(`Starting function group creation: ${functionGroupName}`);
        try {
            // Create client
            const client = (0, clients_1.createAdtClient)(connection);
            const shouldActivate = typedArgs.activate !== false; // Default to true if not specified
            // Validate
            logger?.info(`Validating function group: ${functionGroupName} with package: ${typedArgs.package_name}`);
            let validationState;
            try {
                validationState = await client.getFunctionGroup().validate({
                    functionGroupName,
                    description: typedArgs.description || functionGroupName,
                    packageName: typedArgs.package_name,
                });
            }
            catch (validationError) {
                // Special handling: Ignore "Kerberos library not loaded" error for FunctionGroup validation
                // SAP sometimes returns this error but the object can still be created successfully
                const errorData = typeof validationError.response?.data === 'string'
                    ? validationError.response.data
                    : JSON.stringify(validationError.response?.data || '');
                if (errorData.includes('Kerberos library not loaded')) {
                    logger?.warn(`Function group validation returned Kerberos error, but proceeding with creation: ${functionGroupName}`);
                    // Continue with creation - this is a known issue with FunctionGroup validation
                }
                else {
                    // If validation throws an error, try to parse the response if available
                    if (validationError.response) {
                        const validationResponse = validationError.response;
                        const validationResult = (0, utils_1.parseValidationResponse)(validationResponse);
                        if (validationResult && !validationResult.valid) {
                            const errorMessage = validationResult.message || 'Unknown validation error';
                            logger?.error(`Function group validation failed: ${functionGroupName} - ${errorMessage}`);
                            return (0, utils_1.return_error)(new Error(`Function group validation failed: ${errorMessage}`));
                        }
                    }
                    // If we can't parse the error, return generic error
                    const errorMessage = validationError.message || 'Unknown validation error';
                    logger?.error(`Function group validation failed: ${functionGroupName} - ${errorMessage}`);
                    return (0, utils_1.return_error)(new Error(`Function group validation failed: ${errorMessage}`));
                }
            }
            // Check validation result
            const validationResponse = validationState.validationResponse;
            if (!validationResponse) {
                return (0, utils_1.return_error)(new Error(`Validation did not return a result for function group ${functionGroupName}`));
            }
            const validationResult = (0, utils_1.parseValidationResponse)(validationResponse);
            if (!validationResult || !validationResult.valid) {
                // Try to extract more detailed error message from response
                let errorMessage = validationResult?.message || 'Unknown validation error';
                // If status is 400, try to extract error from response data
                if (validationResponse.status === 400 && validationResponse.data) {
                    try {
                        const { XMLParser } = require('fast-xml-parser');
                        const parser = new XMLParser({
                            ignoreAttributes: false,
                            attributeNamePrefix: '@_',
                        });
                        const parsedData = parser.parse(validationResponse.data);
                        const exception = parsedData['exc:exception'];
                        if (exception) {
                            const msg = exception.message?.['#text'] ||
                                exception.message ||
                                exception.localizedMessage;
                            if (msg) {
                                errorMessage = msg;
                            }
                        }
                    }
                    catch (_parseError) {
                        // If parsing fails, use default message
                    }
                }
                // Special handling: Ignore "Kerberos library not loaded" error for FunctionGroup validation
                // SAP sometimes returns this error but the object can still be created successfully
                const errorData = typeof validationResponse.data === 'string'
                    ? validationResponse.data
                    : JSON.stringify(validationResponse.data || '');
                if (errorData.includes('Kerberos library not loaded') ||
                    errorMessage.includes('Kerberos library not loaded')) {
                    logger?.warn(`Function group validation returned Kerberos error, but proceeding with creation: ${functionGroupName}`);
                    // Continue with creation - this is a known issue with FunctionGroup validation
                }
                else {
                    logger?.error(`Function group validation failed: ${functionGroupName} - ${errorMessage} (status: ${validationResponse.status})`);
                    return (0, utils_1.return_error)(new Error(`Function group validation failed: ${errorMessage}`));
                }
            }
            logger?.info(`✅ Function group validation passed: ${functionGroupName}`);
            // Create
            logger?.info(`Creating function group: ${functionGroupName}`);
            await client.getFunctionGroup().create({
                functionGroupName,
                description: typedArgs.description || functionGroupName,
                packageName: typedArgs.package_name,
                transportRequest: typedArgs.transport_request,
            });
            // Activate if requested
            if (shouldActivate) {
                await client.getFunctionGroup().activate({ functionGroupName });
            }
            logger?.info(`✅ CreateFunctionGroup completed successfully: ${functionGroupName}`);
            return (0, utils_1.return_response)({
                data: JSON.stringify({
                    success: true,
                    function_group_name: functionGroupName,
                    package_name: typedArgs.package_name,
                    transport_request: typedArgs.transport_request || 'local',
                    activated: shouldActivate,
                    message: `Function group ${functionGroupName} created successfully${shouldActivate ? ' and activated' : ''}`,
                }),
            });
        }
        catch (error) {
            logger?.error(`Error creating function group ${functionGroupName}: ${error?.message || error}`);
            logger?.debug(`Error details: ${JSON.stringify({
                message: error.message,
                status: error.response?.status,
                statusText: error.response?.statusText,
            })}`);
            // Check if function group already exists
            if (error.message?.includes('already exists') ||
                error.response?.status === 409) {
                return (0, utils_1.return_error)(new Error(`Function group ${functionGroupName} already exists. Please delete it first or use a different name.`));
            }
            if (error.response?.status === 400) {
                // Try to extract detailed error message from response
                let detailedError = 'Bad request. Check if function group name is valid and package exists.';
                if (error.response?.data) {
                    try {
                        const { XMLParser } = require('fast-xml-parser');
                        const parser = new XMLParser({
                            ignoreAttributes: false,
                            attributeNamePrefix: '@_',
                        });
                        const parsedData = parser.parse(error.response.data);
                        const exception = parsedData['exc:exception'];
                        if (exception) {
                            const msg = exception.message?.['#text'] ||
                                exception.message ||
                                exception.localizedMessage;
                            if (msg) {
                                detailedError = `Bad request: ${msg}`;
                            }
                        }
                    }
                    catch (_parseError) {
                        // If parsing fails, use default message
                        if (typeof error.response.data === 'string' &&
                            error.response.data.length < 500) {
                            detailedError = `Bad request: ${error.response.data}`;
                        }
                    }
                }
                // Special handling: Ignore "Kerberos library not loaded" and "Business partner does not exist" errors for FunctionGroup
                // SAP sometimes returns these errors but the object can still be created successfully
                const errorData = typeof error.response.data === 'string'
                    ? error.response.data
                    : JSON.stringify(error.response.data || '');
                if (errorData.includes('Kerberos library not loaded') ||
                    errorData.includes('Business partner') ||
                    detailedError.includes('Kerberos library not loaded') ||
                    detailedError.includes('Business partner')) {
                    logger?.warn(`Function group creation returned known SAP error, checking whether the object exists: ${functionGroupName}`);
                    // SAP can answer with these errors and still create the group, so
                    // success is reported only when the group can be read back.
                    let exists = false;
                    try {
                        exists = !!(await (0, clients_1.createAdtClient)(connection)
                            .getFunctionGroup()
                            .read({ functionGroupName }));
                    }
                    catch (readError) {
                        logger?.warn(`Could not read back function group ${functionGroupName}: ${readError?.message || readError}`);
                    }
                    if (!exists) {
                        return (0, utils_1.return_error)(new Error(`Function group ${functionGroupName} was not created. ${detailedError}`));
                    }
                    return (0, utils_1.return_response)({
                        data: JSON.stringify({
                            success: true,
                            function_group_name: functionGroupName,
                            package_name: typedArgs.package_name,
                            transport_request: typedArgs.transport_request || 'local',
                            // The error stopped the flow before activation was confirmed.
                            activated: false,
                            message: `Function group ${functionGroupName} exists, but SAP returned an error and activation is not confirmed. ${detailedError}`,
                        }),
                    });
                }
                logger?.error(`Function group creation failed with 400: ${functionGroupName}`);
                return (0, utils_1.return_error)(new Error(detailedError));
            }
            const errorMessage = error.response?.data
                ? typeof error.response.data === 'string'
                    ? error.response.data
                    : JSON.stringify(error.response.data)
                : error.message || String(error);
            return (0, utils_1.return_error)(new Error(`Failed to create function group ${functionGroupName}: ${errorMessage}`));
        }
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleCreateFunctionGroup.js.map