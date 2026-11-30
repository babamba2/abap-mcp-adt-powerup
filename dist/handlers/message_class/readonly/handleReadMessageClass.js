"use strict";
/**
 * ReadMessageClass — the messages of a message class (SE91) through ADT
 * (GET /sap/bc/adt/messageclass/<name>). Read-only.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.messageClassUri = messageClassUri;
exports.handleReadMessageClass = handleReadMessageClass;
const utils_1 = require("../../../lib/utils");
const messageClassXml_1 = require("../messageClassXml");
exports.TOOL_DEFINITION = {
    name: 'ReadMessageClass',
    available_in: ['onprem'],
    description: '[read-only] Read a message class (SE91): package, master language and every message (number, text, self-explanatory flag, long text present). Use before UpdateMessageClass.',
    inputSchema: {
        type: 'object',
        properties: {
            message_class_name: {
                type: 'string',
                description: 'Message class name, e.g. ZMM_MSG',
            },
        },
        required: ['message_class_name'],
    },
};
/** ADT URI of a message class. */
function messageClassUri(name) {
    return `/sap/bc/adt/messageclass/${(0, utils_1.encodeSapObjectName)(name.toUpperCase()).toLowerCase()}`;
}
async function handleReadMessageClass(context, params) {
    const { connection, logger } = context;
    const name = String(params?.message_class_name ?? '')
        .trim()
        .toUpperCase();
    if (!name)
        return (0, utils_1.return_error)(new Error('message_class_name is required'));
    try {
        const resp = await (0, utils_1.makeAdtRequestWithTimeout)(connection, messageClassUri(name), 'GET', 'default', undefined, undefined, {
            Accept: messageClassXml_1.MESSAGE_CLASS_CONTENT_TYPE,
        });
        const xml = typeof resp.data === 'string' ? resp.data : String(resp.data ?? '');
        const info = (0, messageClassXml_1.parseMessageClass)(xml);
        return (0, utils_1.return_response)({
            data: JSON.stringify({
                message_class: info.name || name,
                package: info.packageName,
                master_language: info.masterLanguage,
                description: info.description,
                messages: info.messages,
                count: info.messages.length,
            }, null, 2),
            status: 200,
            statusText: 'OK',
            headers: {},
            config: {},
        });
    }
    catch (error) {
        const status = error?.response?.status;
        logger?.error(`ReadMessageClass ${name} failed: ${error?.message}`);
        return (0, utils_1.return_error)(new Error(status === 404
            ? `Message class ${name} not found (or this system has no ADT message class resource — S/4HANA / BASIS 7.5x+ only).`
            : `Failed to read message class ${name}${status ? ` [${status}]` : ''}: ${(0, utils_1.extractAdtErrorMessage)(error)}`));
    }
}
//# sourceMappingURL=handleReadMessageClass.js.map