"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.variantProblems = variantProblems;
exports.variantDiffers = variantDiffers;
exports.handleCreateProgramVariant = handleCreateProgramVariant;
const rfcBackend_1 = require("../../../lib/rfcBackend");
exports.TOOL_DEFINITION = {
    name: 'CreateProgramVariant',
    available_in: ['onprem'],
    description: '[writes; needs the VARIANT_CREATE action in ZMCP_ADT_DISPATCH] Save a selection screen variant (SE38 / SA38) of a ' +
        'customer report (Z*, Y*, own namespace), e.g. so that the user can start a test with the values filled in. The report ' +
        'is not run. The variant is saved in the logon client of the profile, without a transport request; allowed on DEV ' +
        'and QA profiles, refused in a production client and for SAP reports. An existing variant is never replaced unless overwrite is true, and then only ' +
        'one the same SAP user made. Read the selection screen in the source first: values are in internal format (date ' +
        'YYYYMMDD, numbers with their leading zeros), a checkbox or radio button is "X" or "". Pass every field that matters: ' +
        'a field left out is saved with its first value, and defaults the report sets while it starts (INITIALIZATION) are not ' +
        'in it. For a radio button send the whole group, the others with an empty low. Answers the values read back from SAP; ' +
        '`differs` lists what is not stored as asked, `unsent` the fields you did not send that were saved with a value: ' +
        'check both. Dynamic selections are not supported and obligatory fields are not checked.',
    inputSchema: {
        type: 'object',
        properties: {
            program_name: {
                type: 'string',
                description: 'Executable program, e.g. ZSD_ORDER_LIST',
            },
            variant_name: {
                type: 'string',
                description: 'Variant name, at most 14 characters: A-Z, 0-9, _ and -',
            },
            description: {
                type: 'string',
                description: 'Short text (max 30 characters)',
            },
            values: {
                type: 'array',
                description: 'Selection screen values. A parameter has one entry with low; a select-option has one entry per range line.',
                items: {
                    type: 'object',
                    properties: {
                        name: {
                            type: 'string',
                            description: 'Parameter or select-option name, e.g. P_WERKS, S_MATNR',
                        },
                        low: { type: 'string', description: 'Value (internal format)' },
                        high: {
                            type: 'string',
                            description: 'Upper value of a range (select-options only)',
                        },
                        sign: {
                            type: 'string',
                            enum: ['I', 'E'],
                            description: 'Select-options only; default I',
                        },
                        option: {
                            type: 'string',
                            enum: [
                                'EQ',
                                'NE',
                                'GT',
                                'GE',
                                'LT',
                                'LE',
                                'BT',
                                'NB',
                                'CP',
                                'NP',
                            ],
                            description: 'Select-options only; default EQ, BT with a high value, CP with * in low',
                        },
                    },
                    required: ['name'],
                },
            },
            overwrite: {
                type: 'boolean',
                description: 'Replace an existing variant of the same SAP user (default false). Only when the user asked for it.',
            },
        },
        required: ['program_name', 'variant_name', 'values'],
    },
};
const text = (v) => v === undefined || v === null ? '' : String(v);
const upper = (v) => text(v).trim().toUpperCase();
/** Checks the input before SAP is asked. @returns the reasons it cannot be sent, empty when it is fine */
function variantProblems(args) {
    const out = [];
    const program = upper(args?.program_name);
    const variant = upper(args?.variant_name);
    if (!program)
        out.push('program_name is required');
    else if (!/^(Z|Y|\/)/.test(program))
        out.push(`${program} is not a customer program (Z*, Y*, own namespace)`);
    if (!/^[A-Z0-9_-]{1,14}$/.test(variant))
        out.push('variant_name has 1 to 14 characters: A-Z, 0-9, _ and -');
    if (text(args?.description).length > 30)
        out.push('description has at most 30 characters');
    if (!Array.isArray(args?.values) || !args.values.length)
        out.push('values is required: at least one selection screen field');
    else
        for (const v of args.values) {
            const name = upper(v?.name);
            if (!/^[^\s]{1,8}$/.test(name))
                out.push(`"${name}" is not a selection screen field name`);
            else if (text(v.low).length > 45 || text(v.high).length > 45)
                out.push(`a value of ${name} is longer than 45 characters`);
        }
    return out;
}
/** Fields whose stored lines do not hold what was asked for. */
function variantDiffers(asked, stored) {
    const key = (v) => text(v.name).trim().toUpperCase();
    const same = (a, b) => text(a).trimEnd() === text(b).trimEnd();
    return [
        ...new Set(asked
            .filter((a) => !stored.some((s) => key(s) === key(a) &&
            same(s.low, a.low) &&
            same(s.high, a.high) &&
            (!a.sign || upper(s.sign) === upper(a.sign)) &&
            (!a.option || upper(s.option) === upper(a.option))) &&
            // SAP may leave out a field that is empty
            (text(a.low) ||
                text(a.high) ||
                stored.some((s) => key(s) === key(a))))
            .map(key)),
    ];
}
const fail = (message) => ({
    isError: true,
    content: [{ type: 'text', text: message }],
});
/** CreateProgramVariant: saves a report variant through the dispatcher action VARIANT_CREATE and reports what SAP holds. */
async function handleCreateProgramVariant(context, args) {
    const { connection, logger } = context;
    const problems = variantProblems(args);
    if (problems.length)
        return fail(`CreateProgramVariant: ${problems.join('; ')}`);
    const values = args.values.map((v) => ({
        name: upper(v.name),
        low: text(v.low),
        high: text(v.high),
        sign: upper(v.sign),
        option: upper(v.option),
    }));
    try {
        const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'VARIANT_CREATE', {
            program: upper(args.program_name),
            variant: upper(args.variant_name),
            description: text(args.description).trim(),
            overwrite: args.overwrite === true ? 'X' : '',
            values,
        });
        const saved = typeof result === 'string' ? JSON.parse(result) : result;
        const stored = Array.isArray(saved?.values)
            ? saved.values
            : [];
        const differs = saved?.read_back ? variantDiffers(values, stored) : [];
        return {
            isError: false,
            content: [
                {
                    type: 'text',
                    text: JSON.stringify({
                        ...saved,
                        ...(differs.length ? { differs } : {}),
                        ...(saved?.read_back
                            ? {}
                            : {
                                note: 'Saved, but the values could not be read back: check the variant in SE38.',
                            }),
                    }),
                },
            ],
        };
    }
    catch (error) {
        logger?.error('CreateProgramVariant failed', error);
        const msg = String(error?.message ?? error);
        if (/Unknown action:\s*VARIANT_CREATE/i.test(msg))
            return fail('VARIANT_CREATE is not in ZMCP_ADT_DISPATCH on the connected system. Upload the current dispatcher source ' +
                '(sc4sap abap/zmcp_adt_dispatch.abap, _ecc.abap or _731.abap) there first.');
        return fail(msg.replace(/^ZMCP_ADT_DISPATCH error \(action=VARIANT_CREATE, subrc=\d+\):\s*/, ''));
    }
}
//# sourceMappingURL=handleCreateProgramVariant.js.map