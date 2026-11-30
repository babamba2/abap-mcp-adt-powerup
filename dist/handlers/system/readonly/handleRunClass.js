"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleRunClass = handleRunClass;
const mcp_abap_adt_clients_1 = require("@babamba2/mcp-abap-adt-clients");
const utils_1 = require("../../../lib/utils");
/** Console output kept (a run that writes a whole table stays readable). */
const OUTPUT_MAX = 2_000_000;
exports.TOOL_DEFINITION = {
    name: 'RunClass',
    available_in: ['onprem', 'cloud'],
    description: '[runtime] Run an ABAP class that implements IF_OO_ADT_CLASSRUN (ADT "Run as console application") and return what its main method wrote with out->write( ). Executes code: development systems only (blocked on QA / PRD by the tier guard).',
    inputSchema: {
        type: 'object',
        properties: {
            class_name: {
                type: 'string',
                description: 'Class implementing IF_OO_ADT_CLASSRUN.',
            },
        },
        required: ['class_name'],
    },
};
/**
 * Runs a console class (POST /sap/bc/adt/oo/classrun/<class>) and returns its console text.
 * Used by callers that build a temporary $TMP class to call something (an AMDP procedure) and print the
 * result; the class itself is created / activated / deleted with the usual write tools.
 */
async function handleRunClass(context, args) {
    const { connection, logger } = context;
    try {
        const className = String(args?.class_name ?? '')
            .trim()
            .toUpperCase();
        if (!/^(\/[A-Z0-9_]+\/)?[A-Z0-9_]{1,30}$/.test(className)) {
            throw new Error('Parameter "class_name" must be a class name');
        }
        const executor = new mcp_abap_adt_clients_1.AdtExecutor(connection, logger);
        const response = await executor.getClassExecutor().run({ className });
        const raw = typeof response?.data === 'string'
            ? response.data
            : JSON.stringify(response?.data ?? '');
        const output = raw.length > OUTPUT_MAX ? raw.slice(0, OUTPUT_MAX) : raw;
        return (0, utils_1.return_response)({
            data: JSON.stringify({
                success: true,
                class_name: className,
                output,
                truncated: raw.length > OUTPUT_MAX,
            }, null, 2),
            status: response?.status,
            statusText: response?.statusText,
            headers: response?.headers,
            config: response?.config,
        });
    }
    catch (error) {
        logger?.error('Error running class:', error);
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=handleRunClass.js.map