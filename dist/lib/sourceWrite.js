"use strict";
/**
 * Saving and activating source with SAP_SOURCE_BACKEND=odata (experimental),
 * through dispatcher action SOURCE → ZMCP_ADT_SOURCE action WRITE →
 * ZMCP_ADT_SOURCE_WRITE. Lock, safety checks and release happen inside each
 * SAP call; nothing is held between calls.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SourceWriteError = void 0;
exports.hashSource = hashSource;
exports.callWrite = callWrite;
exports.readNewest = readNewest;
exports.activateViaOData = activateViaOData;
exports.checkProgramViaOData = checkProgramViaOData;
exports.listInactiveViaOData = listInactiveViaOData;
exports.saveViaOData = saveViaOData;
exports.snapshotViaOData = snapshotViaOData;
exports.guardedWriteViaOData = guardedWriteViaOData;
exports.activateAfterWrite = activateAfterWrite;
exports.odataLowLevelRefusal = odataLowLevelRefusal;
const node_crypto_1 = require("node:crypto");
const adtBlock_1 = require("./adtBlock");
const rfcBackend_1 = require("./rfcBackend");
const sourceBackend_1 = require("./sourceBackend");
/** Failed write; `result` says what SAP had already done. */
class SourceWriteError extends Error {
    result;
    constructor(message, result) {
        super(message);
        this.result = result;
        this.name = 'SourceWriteError';
    }
}
exports.SourceWriteError = SourceWriteError;
/** SHA-256 of the source normalised as ZMCP_ADT_SOURCE_WRITE does. */
function hashSource(source) {
    const lines = source.split('\n').map((l) => l.replace(/[ \t\r]+$/, ''));
    while (lines.length && lines[lines.length - 1] === '')
        lines.pop();
    return (0, node_crypto_1.createHash)('sha256').update(lines.join('\n'), 'utf8').digest('hex');
}
function normalise(raw) {
    const list = (v) => (Array.isArray(v) ? v : []);
    return {
        saved: raw?.saved === true,
        activated: raw?.activated === true,
        recorded: raw?.recorded === true,
        local: raw?.local === true,
        checked: raw?.checked === true,
        korrnum: String(raw?.korrnum ?? ''),
        hash: String(raw?.hash ?? ''),
        data: String(raw?.data ?? ''),
        version: String(raw?.version ?? ''),
        published: typeof raw?.published === 'boolean' ? raw.published : undefined,
        changed: raw?.changed === true,
        errors: list(raw?.errors),
        warnings: list(raw?.warnings),
        objects: list(raw?.objects),
    };
}
async function callWrite(connection, op, params, 
/** ZMCP_ADT_SOURCE action: CDS / RAP writes have their own */
action = 'WRITE') {
    const { result: outer } = await (0, rfcBackend_1.callDispatch)(connection, 'SOURCE', {
        action,
        op,
        ...params,
    });
    // the inner return code travels in the result; no answer is never success
    if (typeof outer?.subrc !== 'number' || typeof outer?.result !== 'string') {
        throw new Error(`SOURCE WRITE ${op}: unreadable answer (is ZMCP_ADT_SOURCE up to date?). State of the object unknown, read it.`);
    }
    let result;
    try {
        result = normalise(JSON.parse(outer.result));
    }
    catch {
        throw new Error(`SOURCE WRITE ${op}: unreadable result. State of the object unknown, read it.`);
    }
    const message = String(outer.message ?? '');
    if (outer.subrc !== 0) {
        const detail = result.errors
            .map((e) => `${e.line ? `[L${e.line}] ` : ''}${e.text}`)
            .join(' | ');
        throw new SourceWriteError(`ZMCP_ADT_SOURCE_WRITE ${op} (subrc=${outer.subrc}): ${message}${detail ? ` — ${detail}` : ''}`, result);
    }
    return { message, result };
}
/** Newest saved version (inactive when there is one), as SAP would overwrite it. */
async function readNewest(connection, type, name) {
    return (0, sourceBackend_1.readSource)(connection, type, name, 'inactive');
}
async function activateViaOData(connection, objects) {
    return callWrite(connection, 'ACTIVATE', {
        objects: objects.map((o) => ({
            type: o.type,
            name: o.name.toUpperCase(),
        })),
    });
}
async function checkProgramViaOData(connection, name, source) {
    const { result } = await callWrite(connection, 'CHECK', {
        type: 'PROG',
        name: name.toUpperCase(),
        ...(source !== undefined ? { source: source.replace(/\r\n/g, '\n') } : {}),
    });
    return result;
}
async function listInactiveViaOData(connection) {
    const { result } = await callWrite(connection, 'INACTIVE', {});
    // ZMCP_ADT_SOURCE_WRITE already answers ADT types (PROG/P, PROG/I, FUGR/FF)
    return result.objects.map((o) => ({
        name: String(o.name),
        type: String(o.type),
    }));
}
/** Save (and optionally activate) one program, include or function module. */
async function saveViaOData(connection, args) {
    const name = args.name.toUpperCase();
    let baseHash = args.baseHash;
    if (!baseHash || args.functionGroup) {
        const current = await readNewest(connection, args.type, name);
        if (args.functionGroup &&
            current.function_group?.toUpperCase() !== args.functionGroup.toUpperCase()) {
            throw new Error(`Function module ${name} belongs to group ${current.function_group}, not ${args.functionGroup}. Nothing changed.`);
        }
        baseHash ??= hashSource(current.source);
    }
    const saved = await callWrite(connection, 'SAVE', {
        type: args.type,
        name,
        source: args.source.replace(/\r\n/g, '\n'),
        base_hash: baseHash,
        transport: args.transport ?? '',
    });
    const out = {
        success: true,
        activated: false,
        transport_request: saved.result.korrnum || undefined,
        local: saved.result.local || undefined,
        syntax_checked_before_save: saved.result.checked,
        check_warnings: saved.result.warnings.length
            ? saved.result.warnings
            : undefined,
        message: `${name} saved as inactive version (not activated)`,
        source_size_bytes: args.source.length,
    };
    if (args.activate) {
        try {
            await activateViaOData(connection, [{ type: args.type, name }]);
        }
        catch (error) {
            throw new Error(`${name}: the new source IS saved as inactive version${saved.result.korrnum ? ` on ${saved.result.korrnum}` : ''}, but activation failed; the active version is unchanged. ${error?.message || error}`);
        }
        out.activated = true;
        out.message = `${name} saved and activated`;
    }
    return out;
}
/** Hash of what a guarded write is going to overwrite. Take it BEFORE reading. */
async function snapshotViaOData(connection, program, kind, extra = {}) {
    const { result } = await callWrite(connection, 'SNAPSHOT', {
        name: program.toUpperCase(),
        kind,
        ...extra,
    });
    if (!result.hash)
        throw new Error('SOURCE WRITE SNAPSHOT: no hash returned');
    return result.hash;
}
/** One dispatcher / text pool write under the program lock. */
async function guardedWriteViaOData(connection, inner, program, params, base, extra = {}) {
    const name = program.toUpperCase();
    const { result } = await callWrite(connection, 'GUARDED', {
        name,
        inner,
        inner_params: JSON.stringify({
            ...params,
            program: name,
            transport: extra.transport ?? '',
        }),
        base_hash: base,
        transport: extra.transport ?? '',
        ...(extra.dynpro ? { dynpro: extra.dynpro } : {}),
        ...(extra.language ? { language: extra.language } : {}),
    });
    return result;
}
/** activate=true after a guarded write; the write itself already happened. */
async function activateAfterWrite(connection, program) {
    try {
        await activateViaOData(connection, [{ type: 'PROG', name: program }]);
    }
    catch (error) {
        throw new Error(`The change IS written to ${program}, but activating the program failed: ${error?.message || error}`);
    }
}
/** Low-level writes rely on an ADT lock_handle, which odata cannot take. */
function odataLowLevelRefusal(tool, instead) {
    if ((0, adtBlock_1.getSourceBackend)() !== 'odata')
        return undefined;
    return new Error(`SAP_SOURCE_BACKEND=odata: ${tool} writes without a lock. Nothing was written. Use ${instead}, which locks inside SAP.`);
}
//# sourceMappingURL=sourceWrite.js.map