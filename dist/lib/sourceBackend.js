"use strict";
/**
 * Source reads and search through the dispatcher (action 'SOURCE' →
 * ZMCP_ADT_SOURCE), used when SAP_SOURCE_BACKEND=odata.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSourceNotFound = isSourceNotFound;
exports.readSource = readSource;
exports.listIncludes = listIncludes;
exports.readFunctionGroup = readFunctionGroup;
exports.functionGroupProgram = functionGroupProgram;
exports.listScreenNumbers = listScreenNumbers;
exports.readTransactionRows = readTransactionRows;
exports.readCtsTables = readCtsTables;
exports.searchSource = searchSource;
exports.odataObjectAnswer = odataObjectAnswer;
const rfcBackend_1 = require("./rfcBackend");
/** Dispatcher type → ADT type, as the ADT search answers it. */
const ADT_TYPES = {
    PROG: 'PROG/P',
    INCL: 'PROG/I',
    FUNC: 'FUGR/FF',
    FUGR: 'FUGR/F',
    DDLS: 'DDLS/DF',
    DDLX: 'DDLX/EX',
    BDEF: 'BDEF/BDO',
    SRVD: 'SRVD/SRV',
    SRVB: 'SRVB/SVB',
};
const SEARCH_TYPES = {
    '': '',
    PROG: 'PROG',
    'PROG/P': 'PROG',
    INCL: 'INCL',
    'PROG/I': 'INCL',
    FUNC: 'FUNC',
    'FUGR/FF': 'FUNC',
    FUGR: 'FUGR',
    'FUGR/F': 'FUGR',
    DDLS: 'DDLS',
    'DDLS/DF': 'DDLS',
    DDLX: 'DDLX',
    'DDLX/EX': 'DDLX',
    BDEF: 'BDEF',
    'BDEF/BDO': 'BDEF',
    SRVD: 'SRVD',
    'SRVD/SRV': 'SRVD',
    SRVB: 'SRVB',
    'SRVB/SVB': 'SRVB',
};
/** EV_SUBRC 4 = the object (or requested version) does not exist. */
function isSourceNotFound(error) {
    return /action=SOURCE, subrc=4\)/.test(String(error?.message));
}
async function readSource(connection, type, name, version = 'active') {
    const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', {
        action: 'READ',
        type,
        name: name.toUpperCase(),
        version: version === 'inactive' ? 'I' : 'A',
    });
    // never hand out an unreadable answer as an empty source
    if (typeof result?.source !== 'string') {
        throw new Error(`SOURCE READ ${name}: answer without a source field`);
    }
    // ADT delivers CRLF line ends
    return {
        ...result,
        source: result.source.replace(/\r?\n/g, '\r\n'),
    };
}
/** All nested includes of a program or function group, main program not listed. */
async function listIncludes(connection, type, name) {
    const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', {
        action: 'INCLUDES',
        type,
        name: name.toUpperCase(),
    });
    if (!Array.isArray(result?.includes)) {
        throw new Error(`SOURCE INCLUDES ${name}: answer without an includes list`);
    }
    return result.includes.map(String);
}
async function readFunctionGroup(connection, name) {
    const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', {
        action: 'GROUP',
        name: name.toUpperCase(),
    });
    if (!result?.name) {
        throw new Error(`SOURCE GROUP ${name}: answer without a name`);
    }
    return result;
}
/** Main program of a function group: SAPL<group>, /NS/SAPL<group> in a namespace. */
function functionGroupProgram(group) {
    return group.toUpperCase().replace(/^(\/[^/]+\/)?/, '$1SAPL');
}
/** One read-only SOURCE action whose answer must carry the given lists. */
async function querySource(connection, params, lists) {
    const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', params);
    // an unreadable answer is never an empty result
    if (lists.some((key) => !Array.isArray(result?.[key]))) {
        throw new Error(`SOURCE ${params.action}: answer without ${lists.join(' / ')} (is ZMCP_ADT_SOURCE up to date?)`);
    }
    return result;
}
async function listScreenNumbers(connection, program) {
    const result = await querySource(connection, { action: 'SCREENS', name: program.toUpperCase() }, ['screens']);
    return {
        screens: result.screens.map(String),
        truncated: result.truncated === true,
    };
}
/** Row keys as the database spells them. */
function upperKeys(rows) {
    return rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toUpperCase(), String(v ?? '')])));
}
/** ZMCP_ADT_SOURCE takes at most this many t-codes per call. */
const TCODE_CHUNK = 200;
async function readTransactionRows(connection, names) {
    const tstc = [];
    const tstcp = [];
    for (let i = 0; i < names.length; i += TCODE_CHUNK) {
        const result = await querySource(connection, { action: 'TRANSACTION', names: names.slice(i, i + TCODE_CHUNK) }, ['tstc', 'tstcp']);
        tstc.push(...upperKeys(result.tstc));
        tstcp.push(...upperKeys(result.tstcp));
    }
    return { tstc, tstcp };
}
/**
 * One CTS answer served as the E070 / E07T / E071 reads of lib/legacyTransport,
 * so both paths build the same response.
 */
async function readCtsTables(connection, params) {
    let result;
    try {
        result = await querySource(connection, params, ['headers', 'objects']);
    }
    catch (error) {
        if (params.action !== 'TRANSPORT' || !isSourceNotFound(error))
            throw error;
        result = { headers: [], objects: [] };
    }
    const headers = upperKeys(result.headers);
    const tables = {
        E070: headers,
        E07T: headers.map((h) => ({ TRKORR: h.TRKORR, AS4TEXT: h.AS4TEXT })),
        E071: upperKeys(result.objects),
    };
    return {
        read: async (_c, table) => tables[table] ?? [],
        truncated: result.truncated === true,
    };
}
async function searchSource(connection, pattern, objectType, max) {
    const type = SEARCH_TYPES[(objectType ?? '').trim().toUpperCase()];
    if (type === undefined) {
        throw new Error(`SAP_SOURCE_BACKEND=odata searches PROG, INCL, FUNC, FUGR, DDLS, DDLX, BDEF, SRVD and SRVB only (got object_type '${objectType}').`);
    }
    const { result } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', {
        action: 'SEARCH',
        pattern: pattern.toUpperCase(),
        type,
        max,
    });
    if (!Array.isArray(result?.results)) {
        throw new Error('SOURCE SEARCH: answer without a results list');
    }
    return {
        results: result.results.map((r) => ({
            name: String(r.name),
            type: ADT_TYPES[r.type] ?? String(r.type),
            ...(r.description ? { description: String(r.description) } : {}),
            ...(r.package ? { packageName: String(r.package) } : {}),
        })),
        truncated: result.truncated === true,
    };
}
/** Tool answer of a Get* (data) or Read* (source_code) handler. */
async function odataObjectAnswer(connection, type, nameKey, name, version, dataKey) {
    const read = await readSource(connection, type, name, version);
    const body = {
        success: true,
        [nameKey]: name.toUpperCase(),
        // the version actually delivered: active when there is no inactive one
        version: read.version === 'I' ? 'inactive' : 'active',
        [dataKey]: read.source,
    };
    if (dataKey === 'source_code')
        body.metadata = null;
    if (type === 'CCIMP') {
        // ADT delivers the global class source; the handler code sits in CCIMP
        const main = await readSource(connection, 'CLAS', name);
        body[dataKey] = main.source;
        body.local_implementations = read.source;
    }
    return {
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(body, null, 2) }],
    };
}
//# sourceMappingURL=sourceBackend.js.map