"use strict";
/**
 * Where-used and ST22 dumps through ZMCP_ADT_SOURCE (→ ZMCP_ADT_SOURCE_DIAG),
 * used when SAP_SOURCE_BACKEND=odata. Header facts only: no ADT long text and
 * no variable contents.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.odataWhereUsed = odataWhereUsed;
exports.odataListDumps = odataListDumps;
exports.parseDumpId = parseDumpId;
exports.odataGetDump = odataGetDump;
const legacyDumps_1 = require("./legacyDumps");
const rfcBackend_1 = require("./rfcBackend");
const sourceBackend_1 = require("./sourceBackend");
async function diag(connection, params, list) {
    const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', params);
    // an unreadable answer is never an empty result
    if (!Array.isArray(result?.[list])) {
        throw new Error(`SOURCE ${params.action}: answer without ${list} (are ZMCP_ADT_SOURCE and ZMCP_ADT_SOURCE_DIAG up to date?)`);
    }
    return result;
}
/** Same shape as utils.getWhereUsedList of the client library. */
async function odataWhereUsed(connection, objectName, objectType, maxRows) {
    const result = await diag(connection, {
        action: 'WHERE_USED',
        object_name: objectName,
        object_type: objectType,
        max_rows: maxRows && maxRows > 0 ? Math.floor(maxRows) : 0,
    }, 'references');
    const rows = result.references;
    const truncated = result.truncated === true;
    return {
        objectName: objectName.toUpperCase(),
        objectType,
        totalReferences: rows.length,
        resultDescription: `${rows.length} referencing object(s) (cross-reference tables)`,
        references: rows.map((r) => ({
            name: String(r.name ?? ''),
            type: String(r.type ?? ''),
            uri: '',
            packageName: r.package_name ? String(r.package_name) : undefined,
            responsible: undefined,
            usageInformation: r.include
                ? `include ${r.include}`
                : String(r.usage ?? ''),
            objectIdentifier: undefined,
        })),
        notes: [
            'SAP_SOURCE_BACKEND=odata: searched in the cross-reference tables, not the ADT information system. No object_identifier (GetUsageSnippets needs ADT).',
            ...(truncated
                ? ['The search hit its row cap in SAP: the list is incomplete.']
                : []),
        ],
    };
}
async function odataListDumps(connection, opts) {
    const date_from = (0, legacyDumps_1.toSapDate)(opts.from);
    const date_to = (0, legacyDumps_1.toSapDate)(opts.to);
    const result = await diag(connection, {
        action: 'DUMPS',
        date_from,
        date_to,
        user: opts.user ?? '',
        max_rows: opts.maxRows ?? 200,
    }, 'dumps');
    const { dumps, truncated } = (0, legacyDumps_1.mapDumpListResult)(result);
    return {
        source: 'ZMCP_ADT_SOURCE DUMPS (SNAP headers)',
        // without dates SAP lists the last 7 days
        date_from,
        date_to,
        count: dumps.length,
        truncated,
        dumps,
    };
}
/** Key fields of an ADT dump id (see buildDumpId in legacyDumps). */
function parseDumpId(dumpId) {
    let id = String(dumpId ?? '');
    if (id.includes('%')) {
        try {
            id = decodeURIComponent(id);
        }
        catch {
            // not URL-encoded after all
        }
    }
    if (!/^\d{14}/.test(id) || id.length <= 61 || id.length > 71) {
        throw new Error('SAP_SOURCE_BACKEND=odata: dump_id must be one returned by RuntimeListDumps.');
    }
    const part = (from, to) => id.slice(from, to).trimEnd();
    return {
        datum: part(0, 8),
        uzeit: part(8, 14),
        ahost: part(14, 46),
        uname: part(46, 58),
        mandt: part(58, 61),
        modno: part(61, 71),
    };
}
const EXCERPT_RADIUS = 10;
/** Active source lines around the failing line; the line is marked with '>'. */
async function sourceExcerpt(connection, include, line) {
    if (!include || !(line > 0))
        return undefined;
    for (const type of ['INCL', 'PROG']) {
        try {
            const { source } = await (0, sourceBackend_1.readSource)(connection, type, include);
            const lines = source.split('\r\n');
            const first = Math.max(0, line - 1 - EXCERPT_RADIUS);
            return lines
                .slice(first, line + EXCERPT_RADIUS)
                .map((text, i) => {
                const no = first + i + 1;
                return `${no === line ? '>' : ' '}${no} ${text}`;
            })
                .join('\r\n');
        }
        catch {
            // try the next object type; the excerpt is optional
        }
    }
    return undefined;
}
async function odataGetDump(connection, dumpId) {
    const result = await diag(connection, { action: 'DUMPS', ...parseDumpId(dumpId) }, 'dumps');
    const [dump] = (0, legacyDumps_1.mapDumpListResult)(result).dumps;
    if (!dump)
        throw new Error(`Dump ${dumpId} not found`);
    const excerpt = await sourceExcerpt(connection, dump.include, Number(dump.line));
    return {
        success: true,
        dump_id: dumpId,
        summary: {
            runtimeError: dump.runtime_error,
            program: dump.program,
            user: dump.user,
            date: dump.date,
            time: dump.time,
            host: dump.host,
            client: dump.client,
            termination: { object: dump.include, line: Number(dump.line) || 0 },
        },
        ...(excerpt ? { source_excerpt: excerpt } : {}),
        note: 'SAP_SOURCE_BACKEND=odata: dump header and current active source only. The ST22 long text, call stack and variables need ADT (or ST22).',
    };
}
//# sourceMappingURL=sourceDiag.js.map