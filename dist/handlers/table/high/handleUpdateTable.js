"use strict";
/**
 * UpdateTable Handler - Update Existing ABAP Table DDL Source
 *
 * Uses TableBuilder from @babamba2/mcp-abap-adt-clients for all operations.
 * Session and lock management handled internally by builder.
 *
 * Workflow: lock -> check (new code) -> update (if check OK) -> unlock -> check (inactive version) -> (activate)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleUpdateTable = handleUpdateTable;
const clients_1 = require("../../../lib/clients");
const preCheckBeforeActivation_1 = require("../../../lib/preCheckBeforeActivation");
const utils_1 = require("../../../lib/utils");
const alterFieldsEcc_1 = require("./alterFieldsEcc");
exports.TOOL_DEFINITION = {
    name: 'UpdateTable',
    available_in: ['onprem', 'cloud'],
    description: 'Update DDL source code of an existing ABAP table (on ECC: use add_fields / change_fields / remove_fields instead). Locks the table, uploads new DDL source, and unlocks. Optionally activates after update. Use this to modify existing tables without re-creating metadata.',
    inputSchema: {
        type: 'object',
        properties: {
            table_name: {
                type: 'string',
                description: 'Table name (e.g., ZZ_TEST_TABLE_001). Table must already exist.',
            },
            ddl_code: {
                type: 'string',
                description: "Complete DDL source code for a TRANSPARENT TABLE. IMPORTANT — use the MANDT data element for the client key ('key mandt : mandt not null'), NOT 'abap.clnt' (that's CDS-view syntax). Standard SAP tables (MARA, T001, VBAK, …) all use MANDT. The annotation block CreateTable seeded must be preserved verbatim: #NOT_EXTENSIBLE enhancement category, #TRANSPARENT tableCategory, #A deliveryClass, #RESTRICTED dataMaintenance. Example: '@EndUserText.label : \\'My Table\\' @AbapCatalog.enhancement.category : #NOT_EXTENSIBLE @AbapCatalog.tableCategory : #TRANSPARENT @AbapCatalog.deliveryClass : #A @AbapCatalog.dataMaintenance : #RESTRICTED define table ztst_table { key mandt : mandt not null; key id : abap.char(10); name : abap.char(255); }'",
            },
            ...alterFieldsEcc_1.ALTER_FIELDS_PROPERTIES,
            transport_request: {
                type: 'string',
                description: 'Transport request. Optional if the object is local or already in one.',
            },
            activate: {
                type: 'boolean',
                description: 'Activate table after source update. Default: true.',
            },
        },
        required: ['table_name'],
    },
};
/**
 * Main handler for UpdateTable MCP tool
 *
 * Uses TableBuilder from @babamba2/mcp-abap-adt-clients for all operations
 * Session and lock management handled internally by builder
 */
async function handleUpdateTable(context, args) {
    const { connection, logger } = context;
    try {
        const { table_name, ddl_code, transport_request, activate = true, } = args;
        // Validation
        if (!table_name) {
            return (0, utils_1.return_error)(new Error('table_name is required'));
        }
        const tableName = table_name.toUpperCase();
        // ECC has no DDL source: fields are changed through the DDIC bridge.
        if (process.env.SAP_VERSION?.toUpperCase() === 'ECC') {
            return await (0, alterFieldsEcc_1.handleAlterFieldsEcc)(context, tableName, args);
        }
        if (!ddl_code) {
            return (0, utils_1.return_error)(new Error('ddl_code is required'));
        }
        logger?.info(`Starting table source update: ${tableName}`);
        try {
            // Get configuration from environment variables
            // Create logger for connection (only logs when DEBUG_CONNECTORS is enabled)
            // Create connection directly for this handler call
            // Get connection from session context (set by ProtocolHandler)
            // Connection is managed and cached per session, with proper token refresh via AuthBroker
            logger?.debug(`[UpdateTable] Created separate connection for handler call: ${tableName}`);
        }
        catch (connectionError) {
            const errorMessage = connectionError instanceof Error
                ? connectionError.message
                : String(connectionError);
            logger?.error(`[UpdateTable] Failed to create connection: ${errorMessage}`);
            return (0, utils_1.return_error)(new Error(`Failed to create connection: ${errorMessage}`));
        }
        try {
            // Create client
            const client = (0, clients_1.createAdtClient)(connection);
            // Build operation chain: lock -> check (new code) -> update (if check OK) -> unlock -> check (inactive version) -> (activate)
            // Note: No validation needed for update - table must already exist
            const shouldActivate = activate !== false; // Default to true if not specified
            let activateResponse;
            let lockHandle;
            try {
                // Lock
                lockHandle = await client.getTable().lock({ tableName });
                // Step 1: Check the new DDL before it is saved. SAP answers a save of
                // faulty DDL only with SBD_MESSAGES/007 ("Can't save due to errors in
                // source"), so the check is what names the errors.
                logger?.info(`[UpdateTable] Checking new DDL code before update: ${tableName}`);
                const newCodeCheck = await (0, preCheckBeforeActivation_1.runSyntaxCheck)({ connection, logger }, { kind: 'table', name: tableName, sourceCode: ddl_code });
                if (shouldActivate) {
                    (0, preCheckBeforeActivation_1.assertNoCheckErrors)(newCodeCheck, 'Table', tableName);
                }
                // Step 2: Update. Without activation SAP decides what it saves: a
                // reference to an object that is still inactive may be fine.
                logger?.info(`[UpdateTable] Updating table with DDL code: ${tableName}`);
                try {
                    await client.getTable().update({
                        tableName,
                        ddlCode: ddl_code,
                        transportRequest: transport_request,
                    }, { lockHandle });
                }
                catch (updateError) {
                    (0, preCheckBeforeActivation_1.assertNoCheckErrors)(newCodeCheck, 'Table', tableName);
                    throw updateError;
                }
                logger?.info(`[UpdateTable] Table source code updated: ${tableName}`);
            }
            finally {
                if (lockHandle) {
                    try {
                        await client.getTable().unlock({ tableName }, lockHandle);
                        logger?.info(`[UpdateTable] Table unlocked: ${tableName}`);
                    }
                    catch (unlockError) {
                        logger?.warn(`Failed to unlock table ${tableName}: ${unlockError?.message || unlockError}`);
                    }
                }
            }
            // Step 4: Check inactive version (after unlock)
            logger?.info(`[UpdateTable] Checking inactive version: ${tableName}`);
            try {
                await (0, utils_1.safeCheckOperation)(() => client.getTable().check({ tableName }, 'inactive'), tableName, {
                    debug: (message) => logger?.debug(`[UpdateTable] ${message}`),
                });
                logger?.info(`[UpdateTable] Inactive version check completed: ${tableName}`);
            }
            catch (checkError) {
                // If error was marked as "already checked", continue silently
                if (checkError.isAlreadyChecked) {
                    logger?.info(`[UpdateTable] Table ${tableName} was already checked - this is OK, continuing`);
                }
                else {
                    // Log warning but don't fail - inactive check is informational
                    logger?.warn(`[UpdateTable] Inactive version check had issues: ${tableName}`, {
                        error: checkError instanceof Error
                            ? checkError.message
                            : String(checkError),
                    });
                }
            }
            // Activate if requested
            if (shouldActivate) {
                const activateState = await client.getTable().activate({ tableName });
                activateResponse = activateState.activateResult;
            }
            // SAP answers HTTP 200 also when the activation was cancelled
            const activationWarnings = shouldActivate
                ? (0, preCheckBeforeActivation_1.activationMessagesOrThrow)(activateResponse, 'Table', tableName)
                : [];
            logger?.info(`✅ UpdateTable completed successfully: ${tableName}`);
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
                table_name: tableName,
                transport_request: transport_request || 'local',
                activated: shouldActivate,
                message: shouldActivate
                    ? `Table ${tableName} source updated and activated successfully`
                    : `Table ${tableName} source updated successfully (not activated)`,
                uri: `/sap/bc/adt/ddic/tables/${(0, utils_1.encodeSapObjectName)(tableName)}`,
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
            logger?.error(`Error updating table source ${tableName}:`, error);
            // carries every check error
            if (error?.isPreCheckFailure)
                return (0, utils_1.return_error)(error);
            const errorMessage = error.response?.data
                ? typeof error.response.data === 'string'
                    ? error.response.data
                    : JSON.stringify(error.response.data)
                : error.message || String(error);
            return (0, utils_1.return_error)(new Error(`Failed to update table: ${errorMessage}`));
        }
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleUpdateTable.js.map