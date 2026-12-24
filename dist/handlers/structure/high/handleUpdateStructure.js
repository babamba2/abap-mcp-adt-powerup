"use strict";
/**
 * UpdateStructure Handler - Update Existing ABAP Structure DDL Source
 *
 * Uses StructureBuilder from @babamba2/mcp-abap-adt-clients for all operations.
 * Session and lock management handled internally by builder.
 *
 * Workflow: lock -> check (new code) -> update (if check OK) -> unlock -> check (inactive version) -> (activate)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleUpdateStructure = handleUpdateStructure;
const clients_1 = require("../../../lib/clients");
const preCheckBeforeActivation_1 = require("../../../lib/preCheckBeforeActivation");
const utils_1 = require("../../../lib/utils");
const alterFieldsEcc_1 = require("../../table/high/alterFieldsEcc");
exports.TOOL_DEFINITION = {
    name: 'UpdateStructure',
    available_in: ['onprem', 'cloud'],
    description: 'Update DDL source code of an existing ABAP structure (on ECC: use add_fields / change_fields / remove_fields instead). Locks the structure, uploads new DDL source, and unlocks. Optionally activates after update. Use this to modify existing structures without re-creating metadata.',
    inputSchema: {
        type: 'object',
        properties: {
            structure_name: {
                type: 'string',
                description: 'Structure name (e.g., ZZ_S_TEST_001). Structure must already exist.',
            },
            ddl_code: {
                type: 'string',
                description: "Complete DDL source code for structure. Example: '@EndUserText.label : \\'My Structure\\' @AbapCatalog.tableCategory : #TRANSPARENT define structure zz_s_test_001 { client : abap.clnt not null; id : abap.char(10); name : abap.char(255); }'",
            },
            ...alterFieldsEcc_1.ALTER_FIELDS_PROPERTIES,
            transport_request: {
                type: 'string',
                description: 'Transport request. Optional if the object is local or already in one.',
            },
            activate: {
                type: 'boolean',
                description: 'Activate structure after source update. Default: true.',
            },
        },
        required: ['structure_name'],
    },
};
/**
 * Main handler for UpdateStructure MCP tool
 *
 * Uses StructureBuilder from @babamba2/mcp-abap-adt-clients for all operations
 * Session and lock management handled internally by builder
 */
async function handleUpdateStructure(context, args) {
    const { connection, logger } = context;
    try {
        const { structure_name, ddl_code, transport_request, activate = true, } = args;
        // Validation
        if (!structure_name) {
            return (0, utils_1.return_error)(new Error('structure_name is required'));
        }
        const structureName = structure_name.toUpperCase();
        // ECC has no DDL source: fields are changed through the DDIC bridge.
        if (process.env.SAP_VERSION?.toUpperCase() === 'ECC') {
            return await (0, alterFieldsEcc_1.handleAlterFieldsEcc)(context, structureName, args);
        }
        if (!ddl_code) {
            return (0, utils_1.return_error)(new Error('ddl_code is required'));
        }
        logger?.info(`Starting structure source update: ${structureName}`);
        try {
            // Get configuration from environment variables
            // Create logger for connection (only logs when DEBUG_CONNECTORS is enabled)
            // Create connection directly for this handler call
            // Get connection from session context (set by ProtocolHandler)
            // Connection is managed and cached per session, with proper token refresh via AuthBroker
            logger?.debug(`[UpdateStructure] Created separate connection for handler call: ${structureName}`);
        }
        catch (connectionError) {
            const errorMessage = connectionError instanceof Error
                ? connectionError.message
                : String(connectionError);
            logger?.error(`[UpdateStructure] Failed to create connection: ${errorMessage}`);
            return (0, utils_1.return_error)(new Error(`Failed to create connection: ${errorMessage}`));
        }
        try {
            // Create client
            const client = (0, clients_1.createAdtClient)(connection);
            // Build operation chain: lock -> check (new code) -> update (if check OK) -> unlock -> check (inactive version) -> (activate)
            // Note: No validation needed for update - structure must already exist
            const shouldActivate = activate !== false; // Default to true if not specified
            let activateResponse;
            let lockHandle;
            try {
                // Lock
                lockHandle = await client.getStructure().lock({ structureName });
                // Step 1: Check the new DDL before it is saved (see UpdateTable)
                logger?.info(`[UpdateStructure] Checking new DDL code before update: ${structureName}`);
                const newCodeCheck = await (0, preCheckBeforeActivation_1.runSyntaxCheck)({ connection, logger }, { kind: 'structure', name: structureName, sourceCode: ddl_code });
                if (shouldActivate) {
                    (0, preCheckBeforeActivation_1.assertNoCheckErrors)(newCodeCheck, 'Structure', structureName);
                }
                // Step 2: Update. Without activation SAP decides what it saves: a
                // reference to an object that is still inactive may be fine.
                logger?.info(`[UpdateStructure] Updating structure with DDL code: ${structureName}`);
                try {
                    await client.getStructure().update({
                        structureName,
                        ddlCode: ddl_code,
                        transportRequest: args.transport_request,
                    }, { lockHandle });
                }
                catch (updateError) {
                    (0, preCheckBeforeActivation_1.assertNoCheckErrors)(newCodeCheck, 'Structure', structureName);
                    throw updateError;
                }
                logger?.info(`[UpdateStructure] Structure source code updated: ${structureName}`);
            }
            finally {
                if (lockHandle) {
                    try {
                        await client.getStructure().unlock({ structureName }, lockHandle);
                        logger?.info(`[UpdateStructure] Structure unlocked: ${structureName}`);
                    }
                    catch (unlockError) {
                        logger?.warn(`Failed to unlock structure ${structureName}: ${unlockError?.message || unlockError}`);
                    }
                }
            }
            // Step 4: Check inactive version (after unlock)
            logger?.info(`[UpdateStructure] Checking inactive version: ${structureName}`);
            try {
                await (0, utils_1.safeCheckOperation)(() => client.getStructure().check({ structureName }, 'inactive'), structureName, {
                    debug: (message) => logger?.debug(`[UpdateStructure] ${message}`),
                });
                logger?.info(`[UpdateStructure] Inactive version check completed: ${structureName}`);
            }
            catch (checkError) {
                // If error was marked as "already checked", continue silently
                if (checkError.isAlreadyChecked) {
                    logger?.info(`[UpdateStructure] Structure ${structureName} was already checked - this is OK, continuing`);
                }
                else {
                    // Log warning but don't fail - inactive check is informational
                    logger?.warn(`[UpdateStructure] Inactive version check had issues: ${structureName}`, {
                        error: checkError instanceof Error
                            ? checkError.message
                            : String(checkError),
                    });
                }
            }
            // Activate if requested
            if (shouldActivate) {
                const activateState = await client
                    .getStructure()
                    .activate({ structureName });
                activateResponse = activateState.activateResult;
            }
            // SAP answers HTTP 200 also when the activation was cancelled
            const activationWarnings = shouldActivate
                ? (0, preCheckBeforeActivation_1.activationMessagesOrThrow)(activateResponse, 'Structure', structureName)
                : [];
            logger?.info(`✅ UpdateStructure completed successfully: ${structureName}`);
            // Return success result
            const stepsCompleted = [
                'lock',
                'check_new_code',
                'update',
                'unlock',
                'check_inactive',
            ];
            if (shouldActivate) {
                stepsCompleted.push('activate');
            }
            const result = {
                success: true,
                structure_name: structureName,
                transport_request: transport_request || 'local',
                activated: shouldActivate,
                message: shouldActivate
                    ? `Structure ${structureName} source updated and activated successfully`
                    : `Structure ${structureName} source updated successfully (not activated)`,
                uri: `/sap/bc/adt/ddic/structures/${(0, utils_1.encodeSapObjectName)(structureName)}`,
                steps_completed: stepsCompleted,
                activation_warnings: activationWarnings.length > 0 ? activationWarnings : undefined,
                source_size_bytes: ddl_code.length,
            };
            return (0, utils_1.return_response)({
                data: JSON.stringify(result, null, 2),
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });
        }
        catch (error) {
            logger?.error(`Error updating structure source ${structureName}:`, error);
            // carries every check error
            if (error?.isPreCheckFailure)
                return (0, utils_1.return_error)(error);
            const errorMessage = error.response?.data
                ? typeof error.response.data === 'string'
                    ? error.response.data
                    : JSON.stringify(error.response.data)
                : error.message || String(error);
            return (0, utils_1.return_error)(new Error(`Failed to update structure: ${errorMessage}`));
        }
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleUpdateStructure.js.map