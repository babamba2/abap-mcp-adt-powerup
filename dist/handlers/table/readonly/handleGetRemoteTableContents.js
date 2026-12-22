"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.readRemoteDestinations = readRemoteDestinations;
exports.missingDestinationText = missingDestinationText;
exports.rememberRemoteDestination = rememberRemoteDestination;
exports.splitWhereLines = splitWhereLines;
exports.conditionFields = conditionFields;
exports.dispatchErrorText = dispatchErrorText;
exports.handleGetRemoteTableContents = handleGetRemoteTableContents;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const z = __importStar(require("zod"));
const maskedRead_1 = require("../../../lib/policy/maskedRead");
const hrData_1 = require("../../../lib/policy/hrData");
const maskSecret_1 = require("../../../lib/policy/maskSecret");
const personalMask_1 = require("../../../lib/policy/personalMask");
const tableBlocklist_1 = require("../../../lib/policy/tableBlocklist");
const profile_1 = require("../../../lib/profile");
const rfcBackend_1 = require("../../../lib/rfcBackend");
const utils_1 = require("../../../lib/utils");
const handleGetSqlQuery_1 = require("../../system/readonly/handleGetSqlQuery");
// Same cap as the ABAP REMOTE_READ action; larger extracts page with skip_rows.
const MAX_ROWS = 5000;
// Rows returned when max_rows is not given: enough to see the data shape without a large dump.
const DEFAULT_ROWS = 100;
// RFC_READ_TABLE takes the WHERE clause as OPTIONS lines of at most 72 characters.
const OPTION_WIDTH = 72;
// Saved destinations kept per profile; older ones drop off so the picker list stays short.
const DEST_KEEP = 10;
exports.TOOL_DEFINITION = {
    name: 'GetRemoteTableContents',
    available_in: ['onprem'],
    description: '[read-only; needs the REMOTE_READ action in ZMCP_ADT_DISPATCH] Read rows of one table in another ' +
        'SAP system through an SM59 RFC destination (ABAP connection) with RFC_READ_TABLE, for building ' +
        'realistic test data. Never guess the destination: when the user has not named one, call without ' +
        'it — the error lists the destinations saved for this profile — and let the user pick one of them ' +
        'or enter another. A destination is saved after its first successful read. Business tables are ' +
        'allowed; the table blocklist still applies. One table per call (no joins); a row longer than 512 ' +
        'characters fails, so pick fields. Filter on key / indexed fields (large tables time out otherwise) ' +
        'and page large extracts with skip_rows. Before the first read of a table, check its fields in the REMOTE ' +
        "system (DD03L there, TABNAME = '<table>' AND AS4LOCAL = 'A'): they can differ from the connected system. " +
        'count_only counts every row of the table (no condition; needs the ' +
        'REMOTE_COUNT action of the dispatcher) and answers {count, counted: true} without rows.',
    inputSchema: {
        table_name: z.string().describe('Table in the remote system, e.g. VBAK.'),
        fields: z
            .array(z.string())
            .optional()
            .describe('Fields to read; all fields when omitted (fails above 512 characters per row).'),
        where: z
            .string()
            .optional()
            .describe("Open SQL condition without WHERE, e.g. VKORG = '1000'. No sub-queries. To compare two fields, try the " +
            'table name before the right one: BMENG > VBBE~PIKMG.'),
        max_rows: z
            .number()
            .optional()
            .describe(`Rows to return (default ${DEFAULT_ROWS}, max ${MAX_ROWS}).`),
        skip_rows: z
            .number()
            .optional()
            .describe('Rows to skip first, for paging (default 0). Use a multiple of max_rows: newer systems refuse anything else.'),
        count_only: z
            .boolean()
            .optional()
            .describe('Only the number of rows in the whole table, no rows. Cannot be combined with where.'),
        destination: z
            .string()
            .optional()
            .describe('SM59 RFC destination (ABAP connection, case-sensitive) chosen by the user, e.g. PRDCLNT100. ' +
            'Omit it to get the saved list for this profile (profile config.json → remoteDestinations).'),
        acknowledge_risk: z
            .boolean()
            .optional()
            .describe("Set to true ONLY after the user has explicitly authorized row extraction from an 'ask'-tier protected table."),
        mask: maskedRead_1.maskZod,
    },
};
/** Path of the active profile's config.json, or null when no profile alias is active (legacy sap.env). */
function profileConfigPath() {
    const alias = (0, profile_1.getActiveAlias)();
    if (!alias)
        return null;
    const home = process.env.SC4SAP_HOME_DIR || path.join(os.homedir(), '.sc4sap');
    return path.join(home, 'profiles', alias, 'config.json');
}
/** Destinations saved for the active profile, most recently used first (empty when none / unreadable). */
function readRemoteDestinations() {
    const file = profileConfigPath();
    if (!file || !fs.existsSync(file))
        return [];
    try {
        const list = JSON.parse(fs.readFileSync(file, 'utf8')).remoteDestinations;
        return Array.isArray(list)
            ? list.filter((d) => typeof d === 'string' && d)
            : [];
    }
    catch {
        return [];
    }
}
/** The refusal of a call without a destination: the saved list, so the agent lets the user pick (no default on purpose). */
function missingDestinationText() {
    const saved = readRemoteDestinations();
    return saved.length
        ? `destination is required. Saved for this profile (most recent first): ${saved.join(', ')}. ` +
            'Ask the user to pick one of them or to name another SM59 destination.'
        : 'destination is required and none is saved for this profile yet. Ask the user for the SM59 destination name.';
}
/**
 * Moves `dest` to the front of the saved list and writes config.json back, keeping every other key.
 * A failed write is only reported: the read itself already succeeded.
 */
function rememberRemoteDestination(dest) {
    if (dest.toUpperCase() === 'NONE')
        return; // the connected system itself: nothing to offer again
    const file = profileConfigPath();
    if (!file || !fs.existsSync(file))
        return;
    try {
        const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
        const prev = Array.isArray(cfg.remoteDestinations)
            ? cfg.remoteDestinations
            : [];
        const next = [dest, ...prev.filter((d) => d !== dest)].slice(0, DEST_KEEP);
        if (JSON.stringify(next) === JSON.stringify(prev))
            return;
        cfg.remoteDestinations = next;
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
        fs.renameSync(tmp, file);
    }
    catch (e) {
        process.stderr.write(`[mcp-abap-adt] remote destination not saved: ${String(e)}\n`);
    }
}
/**
 * Splits an Open SQL condition into RFC_READ_TABLE OPTIONS lines of at most `width` characters.
 * Breaks only outside quoted literals, so a literal is never cut in two: at whitespace, and in a run too long
 * without any (IN ('1','2',…)) also after a comma or an opening and before a closing parenthesis.
 * @returns the lines (empty array for an empty condition)
 */
function splitWhereLines(condition, width = OPTION_WIDTH) {
    const tokens = [];
    let cur = '';
    let quoted = false;
    for (const ch of String(condition ?? '')) {
        if (ch === "'")
            quoted = !quoted; // '' inside a literal toggles twice and stays quoted
        if (!quoted && /\s/.test(ch)) {
            if (cur)
                tokens.push(cur);
            cur = '';
            continue;
        }
        cur += ch;
    }
    if (quoted)
        throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'where: unclosed quote in the condition');
    if (cur)
        tokens.push(cur);
    const lines = [];
    let line = '';
    for (const t of tokens.flatMap((x) => x.length > width ? splitAtLists(x) : [x])) {
        if (t.length > width) {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, `where: "${t.slice(0, 40)}…" is longer than ${width} characters; RFC_READ_TABLE cannot split it`);
        }
        if (!line)
            line = t;
        else if (line.length + 1 + t.length <= width)
            line += ` ${t}`;
        else {
            lines.push(line);
            line = t;
        }
    }
    if (line)
        lines.push(line);
    return lines;
}
/** The pieces of a condition run without whitespace, cut after , and ( and before ) outside literals. */
function splitAtLists(run) {
    const parts = [];
    let cur = '';
    let quoted = false;
    const flush = () => {
        if (cur)
            parts.push(cur);
        cur = '';
    };
    for (const ch of run) {
        if (ch === "'")
            quoted = !quoted;
        if (!quoted && ch === ')')
            flush();
        cur += ch;
        if (!quoted && (ch === ',' || ch === '('))
            flush();
    }
    flush();
    return parts;
}
const CONDITION_WORDS = new Set('AND OR NOT IN LIKE BETWEEN IS NULL INITIAL ESCAPE EQ NE LT GT LE GE'.split(' '));
/** The condition in upper case with every literal emptied: only names, operators and numbers are left. */
const withoutLiterals = (where) => where.replace(/'(?:[^']|'')*'/g, "''").toUpperCase();
/** Field names a condition uses, without a leading "table~", each once. */
function conditionFields(where) {
    const names = withoutLiterals(String(where ?? '')).match(/[A-Z_/][\w/]*(?:~[A-Z_/][\w/]*)?/g);
    return [
        ...new Set((names ?? []).map((n) => n.split('~').pop())),
    ].filter((n) => !CONDITION_WORDS.has(n));
}
/** The first comparison whose right side is a bare field name ("BMENG > PIKMG"), or null. */
function bareFieldComparison(where, known) {
    const re = /([A-Z_/][\w/~]*)\s*(<>|<=|>=|=|<|>|\b(?:EQ|NE|LT|GT|LE|GE)\b)\s*([A-Z_/][\w/]*)(?![\w/~])/g;
    for (const [, left, op, right] of withoutLiterals(String(where ?? '')).matchAll(re))
        if (known.has(right))
            return { left, op, right };
    return null;
}
// Field names shown in an error; a very wide table would otherwise fill the answer.
const FIELDS_SHOWN = 300;
/**
 * Says what is wrong with a refused read, from the table's fields in the REMOTE system (DD03L there: the
 * connected system can define the table differently). Read only after a failure, so a good read costs nothing.
 * @returns the message with the reason added, or the message as it was when it is about something else
 */
async function explainRefusedRead(message, connection, params, where) {
    const condition = /WHERE condition is not valid/i.test(message);
    const tooLong = /row is longer than/i.test(message);
    // the newer RFC_READ_TABLE answers a field that does not exist with "no database table"
    const noTable = /has no database table/i.test(message);
    if (!condition &&
        !tooLong &&
        !noTable &&
        !/requested field is not on/i.test(message))
        return message;
    const table = params.table_name;
    let rows = [];
    try {
        const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'REMOTE_READ', {
            destination: params.destination,
            table_name: 'DD03L',
            field_list: ['FIELDNAME', 'POSITION', 'LENG'],
            options: splitWhereLines(`TABNAME = '${table.replace(/'/g, "''")}' AND AS4LOCAL = 'A'`),
            max_rows: MAX_ROWS,
            skip_rows: 0,
        });
        const parsed = typeof result === 'string' ? JSON.parse(result) : result;
        if (Array.isArray(parsed?.rows))
            rows = parsed.rows.filter(Boolean);
    }
    catch {
        /* DD03L not readable there: the general hint below */
    }
    const fields = rows
        .map((r) => ({
        name: String(r.FIELDNAME ?? '').trim(),
        pos: Number(r.POSITION),
        len: Number(r.LENG) || 0,
    }))
        .filter((f) => f.name && !f.name.startsWith('.')) // .INCLUDE rows
        .sort((a, b) => a.pos - b.pos);
    if (!fields.length)
        return `${message}. The fields of ${table} could not be read from DD03L on ${params.destination}; check there that every field used exists`;
    const known = new Set(fields.map((f) => f.name));
    const list = (some, text) => some.slice(0, FIELDS_SHOWN).map(text).join(', ') +
        (some.length > FIELDS_SHOWN
            ? ` … (${some.length - FIELDS_SHOWN} more)`
            : '');
    const asked = condition ? conditionFields(where) : params.field_list;
    const missing = asked.filter((f) => !known.has(f));
    if (!tooLong && missing.length)
        return `${message}. Not in ${table} on ${params.destination}: ${missing.join(', ')}. Available there: ${list(fields, (f) => f.name)}`;
    if (tooLong) {
        const read = params.field_list.length
            ? fields.filter((f) => params.field_list.includes(f.name))
            : fields;
        const total = read.reduce((n, f) => n + f.len, 0);
        return `${message}. The ${read.length} fields asked for have about ${total} characters (DDIC lengths; numbers print longer). Lengths: ${list(read, (f) => `${f.name} ${f.len}`)}`;
    }
    if (noTable)
        return `${message}. Every field asked for is in DD03L of ${params.destination}: ${table} may have no database table there`;
    // an older dispatcher pages without GET_SORTED, which the newer RFC_READ_TABLE refuses with the same exception
    if (condition && params.skip_rows > 0)
        message +=
            '. skip_rows can be the reason too: it must be a multiple of max_rows, and an older ZMCP_ADT_DISPATCH cannot page on a newer system (update it)';
    const cmp = condition ? bareFieldComparison(where, known) : null;
    if (cmp)
        return `${message}. A bare field name on the right side of a comparison is not taken for a field; try it with its table: ${cmp.left} ${cmp.op} ${table}~${cmp.right}`;
    return `${message}. Every field used exists in ${table} on ${params.destination}: check the operators, the literals and the parentheses`;
}
/**
 * callDispatch throws "ZMCP_ADT_DISPATCH error (action=…, subrc=…): <message>" on a non-zero subrc.
 * Returns the REMOTE_READ message unchanged, or an install hint when the dispatcher lacks the action.
 */
function dispatchErrorText(error) {
    const msg = String(error?.message ?? error);
    const unknown = msg.match(/Unknown action:\s*(REMOTE_\w+)/i);
    if (unknown) {
        return (`${unknown[1].toUpperCase()} is not in ZMCP_ADT_DISPATCH on the connected system. Upload the current ` +
            'dispatcher source (sc4sap abap/zmcp_adt_dispatch.abap, _ecc.abap or _731.abap) there first.');
    }
    return (0, hrData_1.explainHrRefusal)(msg.replace(/^ZMCP_ADT_DISPATCH error \(action=REMOTE_\w+, subrc=\d+\):\s*/, ''));
}
/**
 * GetRemoteTableContents: rows of one table in another SAP system via the dispatcher action
 * REMOTE_READ (RFC_READ_TABLE over the SM59 ABAP destination the user named).
 * @returns destination, table, fields [{name,type,length,text}], rows, count — or, without a
 *   destination, an error listing the saved destinations so the agent can ask the user.
 */
async function handleGetRemoteTableContents(context, args) {
    const { connection, logger } = context;
    try {
        if (!args?.table_name) {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'table_name is required');
        }
        const destination = String(args.destination ?? '').trim(); // SM59 names are case-sensitive
        if (!destination) {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, missingDestinationText());
        }
        const tableName = String(args.table_name).trim().toUpperCase();
        const verdict = (0, tableBlocklist_1.evaluateHits)((0, tableBlocklist_1.checkTables)([tableName]), args.acknowledge_risk === true, (0, tableBlocklist_1.activeProfile)());
        if (verdict.kind === 'deny' || verdict.kind === 'ask') {
            logger?.warn(`GetRemoteTableContents ${verdict.kind}: ${tableName}`);
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidRequest, verdict.message);
        }
        if (verdict.kind === 'approved') {
            process.stderr.write(`[mcp-abap-adt][blocklist] AUDIT: user-acknowledged GetRemoteTableContents on ${verdict.tables.join(',')}\n`);
        }
        // a view is checked with its base tables, as the connected system defines it
        await (0, handleGetSqlQuery_1.checkViewBases)(connection, [tableName], args.acknowledge_risk === true, logger);
        // The row count of the whole table: no row leaves the other system, so nothing is masked.
        if (args.count_only === true) {
            if (String(args.where ?? '').trim()) {
                throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'count_only counts every row of the table; it takes no where condition');
            }
            let counted;
            try {
                ({ result: counted } = await (0, rfcBackend_1.callDispatch)(connection, 'REMOTE_COUNT', {
                    destination,
                    table_name: tableName,
                    ...(0, hrData_1.hrDispatchParam)(),
                }));
            }
            catch (e) {
                throw new Error(dispatchErrorText(e));
            }
            rememberRemoteDestination(destination);
            return {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: typeof counted === 'string' ? counted : JSON.stringify(counted),
                    },
                ],
            };
        }
        // Test-data mode: the DDIC of the connected (DEV) system first; no rows when it fails.
        const mask = (0, personalMask_1.maskSpecFrom)(args.mask);
        if (typeof mask === 'string')
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, mask);
        let ddic = null;
        let secret = null;
        if (mask) {
            (0, maskedRead_1.refuseMaskedTables)([tableName]);
            secret = (0, maskSecret_1.loadMaskSecret)();
            try {
                ddic = await (0, maskedRead_1.resolveTableDdic)(connection, tableName, logger);
            }
            catch (e) {
                // A table the connected (DEV) system does not know, e.g. a Z table that exists
                // only in the remote system: no field is known, so every column is masked.
                logger?.warn(`mask: DDIC of ${tableName} not read on the connected system (${String(e)}); every column is masked`);
                ddic = {};
            }
        }
        const requested = Number(args.max_rows) > 0
            ? Math.floor(Number(args.max_rows))
            : DEFAULT_ROWS;
        const params = {
            destination,
            table_name: tableName,
            field_list: Array.isArray(args.fields)
                ? args.fields
                    .map((f) => String(f).trim().toUpperCase())
                    .filter(Boolean)
                : [],
            options: splitWhereLines(args.where),
            max_rows: Math.min(requested, MAX_ROWS),
            skip_rows: Number(args.skip_rows) > 0 ? Math.floor(Number(args.skip_rows)) : 0,
        };
        let result;
        try {
            ({ result } = await (0, rfcBackend_1.callDispatch)(connection, 'REMOTE_READ', {
                ...params,
                ...(0, hrData_1.hrDispatchParam)(),
            }));
        }
        catch (e) {
            throw new Error(await explainRefusedRead(dispatchErrorText(e), connection, params, args.where));
        }
        rememberRemoteDestination(destination); // saved only after a read worked, so typos never enter the list
        if (mask && ddic) {
            let parsed = result;
            if (typeof parsed === 'string') {
                try {
                    parsed = JSON.parse(parsed);
                }
                catch {
                    throw new Error('mask: the remote result is not JSON; rows are not returned');
                }
            }
            return {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify((0, maskedRead_1.maskPayload)(parsed, mask, ddic, null, tableName, secret)),
                    },
                ],
            };
        }
        return {
            isError: false,
            content: [
                {
                    type: 'text',
                    text: typeof result === 'string' ? result : JSON.stringify(result),
                },
            ],
        };
    }
    catch (error) {
        logger?.error('GetRemoteTableContents failed', error);
        return {
            isError: true,
            content: [{ type: 'text', text: `ADT error: ${String(error)}` }],
        };
    }
}
//# sourceMappingURL=handleGetRemoteTableContents.js.map