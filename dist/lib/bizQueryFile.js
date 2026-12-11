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
exports.BIZ_FILE_PATTERN = exports.RUN_TAG_PATTERN = exports.BIZ_OUTPUT_SUBDIR = void 0;
exports.connectionHost = connectionHost;
exports.validateRunTag = validateRunTag;
exports.buildBizEnvelope = buildBizEnvelope;
exports.arrayCounts = arrayCounts;
exports.summarizeBizEnvelope = summarizeBizEnvelope;
exports.writeBizEnvelope = writeBizEnvelope;
/**
 * output: "file" for RunBusinessQuery.
 *
 * The rows of a business query are evidence for the impact graph of the assist
 * skill. They must not pass through the model, so with output="file" the answer
 * is written as one envelope file under <output root>/biz/ and the tool returns
 * only the file path and counts.
 *
 * Envelope: { request, runTag, alias, system, client, readAt, ok, mode, subrc, message, result }.
 * `system` and `client` come from the MCP connection (SAP returns neither).
 * The file name is chosen here (UTC stamp + random), created exclusively so a
 * retry or a second session never overwrites evidence.
 */
const crypto = __importStar(require("node:crypto"));
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const sourceOutput_1 = require("./sourceOutput");
exports.BIZ_OUTPUT_SUBDIR = 'biz';
exports.RUN_TAG_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** The only file name shape this module writes (ingest pins the same pattern). */
exports.BIZ_FILE_PATTERN = /^biz-\d{17}-[a-f0-9]{8}\.json$/;
/** Host of SAP_URL without credentials or path; null when it cannot be read. */
function connectionHost(url) {
    if (!url)
        return null;
    try {
        return new URL(url).host || null;
    }
    catch {
        return null;
    }
}
function validateRunTag(v) {
    if (v === undefined || v === null || v === '')
        return null;
    const s = String(v);
    if (!exports.RUN_TAG_PATTERN.test(s)) {
        throw new Error('runTag must match [A-Za-z0-9_-] and be 1-32 characters long');
    }
    return s;
}
function buildBizEnvelope(input) {
    return {
        request: {
            action: input.action,
            params: input.params,
            precheck: input.precheck,
        },
        runTag: input.runTag,
        alias: input.alias ?? null,
        system: connectionHost(input.sapUrl),
        client: input.sapClient ? String(input.sapClient) : null,
        readAt: input.now.toISOString(),
        ok: input.result.subrc === 0,
        mode: input.mode,
        subrc: input.result.subrc,
        message: input.result.message,
        result: input.result.result,
    };
}
/**
 * Counts per array field of `result`: kv rows ({row, name, value}) are counted
 * as distinct `row` values, every other array by length. Generic on purpose:
 * this server does not read the action catalog.
 */
function arrayCounts(result) {
    const counts = {};
    if (!result || typeof result !== 'object')
        return counts;
    for (const [key, value] of Object.entries(result)) {
        if (!Array.isArray(value))
            continue;
        const isKv = value.length > 0 &&
            value.every((r) => r &&
                typeof r === 'object' &&
                'row' in r &&
                'name' in r &&
                'value' in r);
        counts[key] = isKv
            ? new Set(value.map((r) => String(r.row))).size
            : value.length;
    }
    return counts;
}
function summarizeBizEnvelope(env, file) {
    const result = env.result && typeof env.result === 'object'
        ? env.result
        : {};
    const hidden = Number(result.hidden_no_auth);
    return {
        ok: env.ok,
        mode: env.mode,
        subrc: env.subrc,
        message: env.message,
        failed: result.failed === true,
        file,
        arrayCounts: arrayCounts(result),
        messageCount: Array.isArray(result.messages) ? result.messages.length : 0,
        truncated: result.truncated === true,
        hidden_no_auth: Number.isFinite(hidden) ? hidden : 0,
    };
}
function stamp(now) {
    return now
        .toISOString()
        .replace(/[-:.TZ]/g, '')
        .slice(0, 17);
}
/** Write the envelope exclusively under <root>/biz/ and return the absolute path. */
function writeBizEnvelope(env, now = new Date()) {
    const body = JSON.stringify(env);
    for (let attempt = 0; attempt < 5; attempt++) {
        const name = `biz-${stamp(now)}-${crypto.randomBytes(4).toString('hex')}.json`;
        const target = (0, sourceOutput_1.safeOutputPath)(path.join(exports.BIZ_OUTPUT_SUBDIR, name));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        try {
            fs.writeFileSync(target, body, {
                encoding: 'utf8',
                flag: 'wx',
                mode: 0o600,
            });
            return target;
        }
        catch (e) {
            if (e?.code !== 'EEXIST')
                throw e;
        }
    }
    throw new Error('could not create a unique business-query file');
}
//# sourceMappingURL=bizQueryFile.js.map