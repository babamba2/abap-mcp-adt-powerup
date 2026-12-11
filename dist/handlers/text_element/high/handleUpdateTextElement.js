"use strict";
/**
 * UpdateTextElement Handler (High-level) - Modify an existing text element
 *
 * Lock program → READ text pool → replace matching row → WRITE back →
 * unlock → optional activate. Errors if the row does not exist.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleUpdateTextElement = handleUpdateTextElement;
const fast_xml_parser_1 = require("fast-xml-parser");
const adtBlock_1 = require("../../../lib/adtBlock");
const rfcBackend_1 = require("../../../lib/rfcBackend");
const sourceWrite_1 = require("../../../lib/sourceWrite");
const textpoolTransport_1 = require("../../../lib/textpoolTransport");
const utils_1 = require("../../../lib/utils");
const ACCEPT_LOCK = 'application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result;q=0.8, application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result2;q=0.9';
const MAX_ENTRY_LEN = 132;
exports.TOOL_DEFINITION = {
    name: 'UpdateTextElement',
    available_in: ['onprem', 'legacy'],
    description: 'Update an existing text element in an ABAP program text pool. Handles lock/unlock automatically.',
    inputSchema: {
        type: 'object',
        properties: {
            program_name: { type: 'string', description: 'Parent program name.' },
            text_type: {
                type: 'string',
                description: '"I"|"S"|"R"|"H" — see GetTextElement.',
                enum: ['I', 'S', 'R', 'H'],
            },
            key: {
                type: 'string',
                description: 'Row key. Required except for "R" (single program title).',
            },
            text: {
                type: 'string',
                description: `New text content (max ${MAX_ENTRY_LEN} characters).`,
            },
            language: {
                type: 'string',
                description: 'Language key. Defaults to SAP logon language.',
            },
            transport_request: {
                type: 'string',
                description: 'Transport request that records the text pool (LIMU REPT) before it is written. Required unless the program is in a local ($) package; the request must be modifiable and hold a task of the SAP user.',
            },
            activate: {
                type: 'boolean',
                description: 'Activate the parent program after write. Default: false.',
            },
        },
        required: ['program_name', 'text_type', 'text'],
    },
};
function keyMatches(a, b) {
    return a.trim().toUpperCase() === b.trim().toUpperCase();
}
async function handleUpdateTextElement(context, params) {
    const { connection, logger } = context;
    const args = params;
    if (!args.program_name || !args.text_type || typeof args.text !== 'string') {
        return (0, utils_1.return_error)(new Error('Missing required parameters: program_name, text_type, text'));
    }
    if ((0, utils_1.isCloudConnection)()) {
        return (0, utils_1.return_error)(new Error('Text elements are not available on cloud systems (ABAP Cloud).'));
    }
    const programName = args.program_name.toUpperCase();
    const textType = args.text_type.toUpperCase();
    const language = (args.language || '').toUpperCase();
    const shouldActivate = args.activate === true;
    let rowKey = (args.key || '').trim().toUpperCase();
    if (textType === 'R') {
        rowKey = rowKey || programName;
    }
    else if (!rowKey) {
        return (0, utils_1.return_error)(new Error(`key is required for text_type "${textType}"`));
    }
    if (args.text.length > MAX_ENTRY_LEN) {
        return (0, utils_1.return_error)(new Error(`text exceeds max length (${MAX_ENTRY_LEN} chars): got ${args.text.length}`));
    }
    const encodedProgram = (0, utils_1.encodeSapObjectName)(programName);
    const programUrl = `/sap/bc/adt/programs/programs/${encodedProgram}`;
    logger?.info(`Updating text element: ${programName} ${textType}/${rowKey}${language ? ` [${language}]` : ''}`);
    let lockHandle;
    // odata: no lock is held between calls; the write locks inside SAP
    const odata = (0, adtBlock_1.getSourceBackend)() === 'odata';
    try {
        if (!odata) {
            const lockResponse = await (0, utils_1.makeAdtRequestWithTimeout)(connection, `${programUrl}?_action=LOCK&accessMode=MODIFY`, 'POST', 'default', null, undefined, { Accept: ACCEPT_LOCK });
            const parser = new fast_xml_parser_1.XMLParser({
                ignoreAttributes: false,
                attributeNamePrefix: '',
            });
            const parsed = parser.parse(lockResponse.data || '');
            lockHandle =
                parsed?.['asx:abap']?.['asx:values']?.DATA?.LOCK_HANDLE ||
                    lockResponse.headers?.['x-sap-adt-lock-handle'];
            if (!lockHandle) {
                throw new Error(`Failed to obtain lock handle for program ${programName}`);
            }
        }
        // what the write will compare against: taken before the read
        const base = odata
            ? await (0, sourceWrite_1.snapshotViaOData)(connection, programName, 'TEXT', { language })
            : '';
        const { result: fetched } = await (0, rfcBackend_1.callTextpool)(connection, 'READ', {
            program: programName,
            language,
        });
        const rowsIn = Array.isArray(fetched) ? fetched : [];
        const rows = rowsIn.map((r) => ({
            ID: String(r?.ID ?? r?.id ?? '').toUpperCase(),
            KEY: String(r?.KEY ?? r?.key ?? ''),
            ENTRY: String(r?.ENTRY ?? r?.entry ?? ''),
            LENGTH: Number(r?.LENGTH ?? r?.length ?? 0),
        }));
        const idx = rows.findIndex((r) => r.ID === textType && keyMatches(r.KEY, rowKey));
        if (idx < 0) {
            throw new Error(`Text element not found: ${programName} ${textType}/${rowKey}. Use CreateTextElement to add it.`);
        }
        rows[idx] = {
            ID: textType,
            KEY: rowKey,
            ENTRY: args.text,
            LENGTH: args.text.length,
        };
        // LIMU REPT on the request first — INSERT TEXTPOOL records nothing.
        let transport;
        if (odata) {
            const written = await (0, sourceWrite_1.guardedWriteViaOData)(connection, 'TEXTPOOL_WRITE', programName, { language, textpool_json: JSON.stringify(rows) }, base, { transport: args.transport_request, language });
            transport = {
                recorded: written.recorded,
                korrnum: written.korrnum,
                local: written.local,
            };
        }
        else {
            transport = await (0, textpoolTransport_1.recordTextpoolTransport)(connection, programName, args.transport_request);
            await (0, rfcBackend_1.callTextpool)(connection, 'WRITE', {
                program: programName,
                language,
                textpool_json: JSON.stringify(rows),
            });
        }
        if (lockHandle) {
            await (0, utils_1.makeAdtRequestWithTimeout)(connection, `${programUrl}?_action=UNLOCK&lockHandle=${encodeURIComponent(lockHandle)}`, 'POST', 'default');
            lockHandle = undefined;
        }
        if (shouldActivate && odata) {
            await (0, sourceWrite_1.activateAfterWrite)(connection, programName);
        }
        else if (shouldActivate) {
            const activationXml = `<?xml version="1.0" encoding="utf-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core"><adtcore:objectReference adtcore:uri="${programUrl}" adtcore:name="${programName}"/></adtcore:objectReferences>`;
            await (0, utils_1.makeAdtRequestWithTimeout)(connection, '/sap/bc/adt/activation', 'POST', 'long', activationXml, { method: 'activate', preauditRequested: 'true' }, {
                'Content-Type': 'application/vnd.sap.adt.activation.request+xml; charset=utf-8',
            });
        }
        logger?.info(`✅ Text element updated: ${programName} ${textType}/${rowKey}`);
        return (0, utils_1.return_response)({
            data: JSON.stringify({
                success: true,
                program_name: programName,
                text_type: textType,
                key: rowKey,
                text: args.text,
                length: args.text.length,
                language: language || null,
                activated: shouldActivate,
                transport,
                message: shouldActivate
                    ? `Text element ${programName} ${textType}/${rowKey} updated and activated.`
                    : `Text element ${programName} ${textType}/${rowKey} updated (not activated).`,
                steps_completed: [
                    'lock',
                    'read',
                    'write',
                    'unlock',
                    ...(shouldActivate ? ['activate'] : []),
                ],
            }, null, 2),
            status: 200,
            statusText: 'OK',
            headers: {},
            config: {},
        });
    }
    catch (error) {
        if (lockHandle) {
            try {
                await (0, utils_1.makeAdtRequestWithTimeout)(connection, `${programUrl}?_action=UNLOCK&lockHandle=${encodeURIComponent(lockHandle)}`, 'POST', 'default');
            }
            catch {
                /* ignore */
            }
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger?.error(`Error updating text element: ${errorMessage}`);
        return (0, utils_1.return_error)(new Error(`Failed to update text element: ${errorMessage}`));
    }
}
//# sourceMappingURL=handleUpdateTextElement.js.map