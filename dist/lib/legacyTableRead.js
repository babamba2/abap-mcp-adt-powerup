"use strict";
/**
 * Table reads on legacy systems (BASIS < 7.50, e.g. ECC 6.0 EhP7).
 *
 * The ADT data-preview endpoints behind GetSqlQuery (/datapreview/freestyle)
 * and GetTableContents (/datapreview/ddic) do not exist there, so the client
 * library refuses both. This module answers the same requests through the
 * ZMCP_ADT_DISPATCH action TABLE_READ instead — a read-only, allow-listed
 * SELECT on one table (abap/zmcp_adt_dispatch_ecc.abap, FORM table_read).
 *
 * Only simple single-table statements are translated:
 *   SELECT f1, f2 | * FROM tab [AS a] [WHERE <condition>] [ORDER BY …]
 *   SELECT COUNT(*) [AS name] FROM tab [WHERE <condition>]  (count_only)
 * The WHERE text is passed on as an Open SQL condition; the ABAP side rejects
 * sub-queries and any table outside its allow list. JOINs, UNION, GROUP BY and
 * aggregates are refused here with a clear message.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DISPATCH_MAX_ROWS = exports.LEGACY_READABLE_TABLES = void 0;
exports.isDispatcherCredentialTable = isDispatcherCredentialTable;
exports.isLegacyUnsupported = isLegacyUnsupported;
exports.parseCountSelect = parseCountSelect;
exports.parseSimpleSelect = parseSimpleSelect;
exports.legacyTableCount = legacyTableCount;
exports.legacyTableRead = legacyTableRead;
const hrData_1 = require("./policy/hrData");
const tableBlocklist_1 = require("./policy/tableBlocklist");
const rfcBackend_1 = require("./rfcBackend");
/** Tables the dispatcher's TABLE_READ accepts (keep in sync with the ABAP allow list). */
exports.LEGACY_READABLE_TABLES = [
    'MODACT',
    'MODATTR',
    'MODSAP',
    'GB31',
    'GB92',
    'GB93',
    'T001D',
    'T001Q',
    'TBE24',
    'TBE34',
    'TPS34',
    'TFRM',
    'TFRMT',
    'T100',
    'TSTC',
    'TSTCP',
    'DD03L',
    'DD04L',
];
/** Row cap of the ABAP TABLE_READ action (FORM table_read: max_rows > 5000 → 5000). */
exports.DISPATCH_MAX_ROWS = 5000;
/** PFCG tables the dispatcher still reads (role design and role-user assignment). */
const READABLE_AGR = new Set([
    'AGR_DEFINE',
    'AGR_TEXTS',
    'AGR_FLAGS',
    'AGR_AGRS',
    'AGR_TCODES',
    'AGR_1251',
    'AGR_1252',
    'AGR_USERS',
]);
/**
 * True for the credential / user master tables TABLE_READ refuses on every
 * profile, off included (same list as the ABAP guard in FORM table_read).
 * @param table table name, any case
 */
function isDispatcherCredentialTable(table) {
    const t = table.toUpperCase();
    if (['RFCDES', 'RSECTAB', 'RSECACTB'].includes(t))
        return true;
    if (t.startsWith('AGR_'))
        return !READABLE_AGR.has(t);
    return /^(USR|UST|SSF_PSE|STRUST|SNC|TRUSTED|RSAU)/.test(t);
}
/** True for the client library's "not supported on this SAP system (legacy …)" refusal. */
function isLegacyUnsupported(error) {
    return /not supported on this SAP system \(legacy|BASIS < 7\.50/i.test(String(error?.message ?? error));
}
/** One line of SQL, single spaces, no closing semicolon. */
const oneLine = (sql) => String(sql ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/;$/, '');
/** The statement's code: quoted values emptied, so a name such as 'ZAAA_SELECTION' or 'JOIN' is not read as a keyword. */
const withoutLiterals = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''");
/**
 * Parse "SELECT COUNT(*) [AS name] FROM tab [WHERE <condition>]" into
 * { table, where, column }, or null for anything else.
 */
function parseCountSelect(sql) {
    const text = oneLine(sql);
    const code = withoutLiterals(text);
    if (/\b(JOIN|UNION|GROUP BY|HAVING|ORDER BY)\b/i.test(code))
        return null;
    const m = /^SELECT COUNT ?\( ?\* ?\)(?: AS ([A-Za-z]\w*))? FROM ([A-Za-z0-9_/]+)(?: WHERE (.+))?$/i.exec(text);
    if (!m)
        return null;
    const [, column = 'COUNT', table, where = ''] = m;
    if (/\bSELECT\b/i.test(withoutLiterals(where)))
        return null;
    return {
        table: table.toUpperCase(),
        where: where.trim(),
        column: column.toUpperCase(),
    };
}
/**
 * Parse a single-table SELECT into { table, fields, where }. Returns null for
 * anything else (joins, unions, aggregates, grouping, sub-selects).
 */
function parseSimpleSelect(sql) {
    const text = oneLine(sql);
    if (/\b(JOIN|UNION|GROUP BY|HAVING)\b/i.test(withoutLiterals(text)))
        return null;
    const m = /^SELECT (?:SINGLE |DISTINCT )?(.+?) FROM ([A-Za-z0-9_/]+)(?: (?:AS )?(?!WHERE\b|ORDER\b|UP\b)([A-Za-z]\w*))?(?: WHERE (.+?))?(?: ORDER BY .+?)?(?: UP TO \d+ ROWS)?$/i.exec(text);
    if (!m)
        return null;
    const [, fieldList, table, alias, where = ''] = m;
    if (/\bSELECT\b/i.test(withoutLiterals(where)))
        return null;
    if (/\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(fieldList))
        return null;
    const stripAlias = (s) => s.trim().replace(/^\w+~/, '');
    const fields = fieldList.trim() === '*'
        ? []
        : fieldList
            .split(',')
            .map((f) => stripAlias(f).toUpperCase())
            .filter(Boolean);
    const cond = alias
        ? where.replace(new RegExp(`\\b${alias}~`, 'gi'), '')
        : where.replace(/\b\w+~/g, '');
    return { table: table.toUpperCase(), fields, where: cond.trim() };
}
/** One TABLE_READ call; a refusal says what this system's dispatcher can read. */
async function tableRead(connection, table, params) {
    // Blocklist profile "off": ask the dispatcher to drop its delivery-class
    // rule, so business tables are readable with the user's SE16 authority.
    const allTables = (0, tableBlocklist_1.activeProfile)() === 'off';
    try {
        const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'TABLE_READ', {
            table_name: table,
            ...params,
            ...(allTables ? { all_tables: 'X' } : {}),
            ...(0, hrData_1.hrDispatchParam)(),
        });
        return result;
    }
    catch (e) {
        const msg = String(e?.message ?? e);
        const hr = (0, hrData_1.explainHrRefusal)(msg);
        if (hr !== msg)
            throw new Error(hr);
        if (allTables && /is not allowed/i.test(msg)) {
            throw new Error(isDispatcherCredentialTable(table)
                ? `${msg} — credential / user master tables stay closed on every blocklist profile, off included.`
                : `${msg} — MCP_BLOCKLIST_PROFILE=off, but the ZMCP_ADT_DISPATCH installed on this system predates the all_tables flag (2026-11-17). Reinstall the dispatcher (abap/zmcp_adt_dispatch_ecc.abap or _731.abap) to read business tables.`);
        }
        if (/is not allowed/i.test(msg)) {
            throw new Error(`${msg} — table reads on this SAP release (BASIS < 7.50) go through ZMCP_ADT_DISPATCH TABLE_READ, which reads customizing / system tables (delivery class C, G, E, S, W — W since the 2026-10-28 dispatcher; dispatchers installed before 2026-10 accept only ${exports.LEGACY_READABLE_TABLES.join(', ')}) and, since the 2026-11-18 dispatcher, customer tables (Z*, Y*, own namespaces) of any class with your SE16 authority; SAP business tables and personal-data customer tables stay closed.`);
        }
        throw e;
    }
}
/**
 * Count the matching rows through TABLE_READ (count_only) and return them in
 * the GetSqlQuery response shape: one row, one column. The same allow rules as
 * a read apply. An older dispatcher ignores count_only and answers a row: that
 * row is dropped and the reinstall is asked for.
 */
async function legacyTableCount(connection, req) {
    const table = req.table.toUpperCase();
    const result = await tableRead(connection, table, {
        field_list: [],
        condition: req.where,
        max_rows: 1,
        count_only: 'X',
    });
    if (!(result?.counted ?? result?.COUNTED)) {
        throw new Error('Row counting needs a newer ZMCP_ADT_DISPATCH on this system (TABLE_READ count_only). Reinstall the dispatcher (abap/zmcp_adt_dispatch_ecc.abap or _731.abap).');
    }
    const total = String(result?.count ?? result?.COUNT ?? '');
    return {
        sql_query: req.sqlQuery ?? `SELECT COUNT(*) FROM ${table}`,
        row_number: 1,
        total_rows: 1,
        columns: [{ name: req.column, type: 'C' }],
        rows: [{ [req.column]: total }],
    };
}
/**
 * Read rows through ZMCP_ADT_DISPATCH TABLE_READ and return them in the
 * GetSqlQuery response shape.
 */
async function legacyTableRead(connection, req) {
    const table = req.table.toUpperCase();
    // The dispatcher decides which tables are readable: older installs accept
    // LEGACY_READABLE_TABLES only, newer ones any customizing / system table
    // (delivery class C, G, E, S, W) except credential tables, and since
    // 2026-11-18 customer tables (Z*, Y*, own namespaces) of any class with the
    // user's SE16 authority, personal-data tables excepted.
    // Ask for one row more than requested, so a full page is only reported as
    // truncated when more rows really exist. The ABAP side caps at
    // DISPATCH_MAX_ROWS; at that cap a full page still counts as truncated.
    const fetchRows = Math.min(req.maxRows + 1, exports.DISPATCH_MAX_ROWS);
    // Blocklist profile "off": ask the dispatcher to drop its delivery-class
    // rule, so business tables are readable with the user's SE16 authority.
    const result = await tableRead(connection, table, {
        field_list: req.fields ?? [],
        condition: req.where ?? '',
        max_rows: fetchRows,
    });
    const all = Array.isArray(result?.rows ?? result?.ROWS)
        ? (result.rows ?? result.ROWS)
        : [];
    const truncated = all.length > req.maxRows ||
        (req.maxRows >= exports.DISPATCH_MAX_ROWS && all.length >= exports.DISPATCH_MAX_ROWS);
    const rows = all.slice(0, req.maxRows);
    const names = req.fields?.length
        ? req.fields
        : rows.length
            ? Object.keys(rows[0])
            : [];
    return {
        sql_query: req.sqlQuery ?? `SELECT * FROM ${table}`,
        row_number: req.maxRows,
        total_rows: rows.length,
        columns: names.map((name) => ({ name: name.toUpperCase(), type: 'C' })),
        rows: rows.map((r) => {
            const out = {};
            for (const [k, v] of Object.entries(r))
                out[k.toUpperCase()] = v;
            return out;
        }),
        ...(truncated ? { truncated: true } : {}),
    };
}
//# sourceMappingURL=legacyTableRead.js.map