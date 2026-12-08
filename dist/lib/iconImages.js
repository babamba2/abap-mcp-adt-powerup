"use strict";
/**
 * GetIconImages — read SAP classic icon bitmaps (GIF) from the system's MIME repository through ICF.
 *
 * Read-only, nothing is written to SAP. The URL is built ONLY from a validated icon file name
 * (^[a-z0-9_]{1,30}$ after normalisation) under a fixed list of base paths; no user-supplied path, no
 * redirects (maxRedirects 0), size cap 64 KB, GIF magic check. The body is fetched as raw bytes with an
 * own axios call (the shared ADT request path decodes the body as UTF-8 text, which would corrupt a GIF),
 * using the connection's own base URL and auth headers.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_ICON_BYTES = exports.MAX_ICON_NAMES = exports.ICON_BASE_PATHS = void 0;
exports.normalizeIconName = normalizeIconName;
exports.checkGif = checkGif;
exports.fetchIconImages = fetchIconImages;
exports.connectionIconFetcher = connectionIconFetcher;
const node_https_1 = require("node:https");
const axios_1 = __importDefault(require("axios"));
/** Fixed ICF base paths, tried in this order (the first that serves an image is remembered). */
exports.ICON_BASE_PATHS = [
    '/sap/public/bc/icons/',
    '/sap/public/bc/its/mimes/system/99/gif/',
    '/sap/bc/bsp/sap/public/bc/icons/',
];
exports.MAX_ICON_NAMES = 60;
exports.MAX_ICON_BYTES = 64 * 1024;
const NAME_RE = /^[a-z0-9_]{1,30}$/;
/**
 * Normalise an INTERNAL code (@B_OKAY@) or a file name (s_b_okay) to the file base name, or null when it is
 * not a plain icon name. Anything that is not printable ASCII is rejected before lowercasing (so e.g. the
 * Kelvin sign cannot fold into a letter).
 */
function normalizeIconName(raw) {
    if (typeof raw !== 'string')
        return null;
    let s = raw.trim();
    if (!/^[\x21-\x7e]+$/.test(s))
        return null;
    if (s.startsWith('@') && s.endsWith('@') && s.length > 2)
        s = s.slice(1, -1);
    s = s.toLowerCase();
    if (!s.startsWith('s_'))
        s = `s_${s}`;
    return NAME_RE.test(s) ? s : null;
}
/** GIF magic check ("GIF87a" / "GIF89a") and size cap. */
function checkGif(bytes) {
    if (bytes.length > exports.MAX_ICON_BYTES)
        return 'image too large';
    if (bytes.length < 10 || bytes.subarray(0, 4).toString('latin1') !== 'GIF8') {
        return 'not a GIF';
    }
    return null;
}
async function fetchIconImages(names, fetcher) {
    const result = {
        success: true,
        images: [],
        missing: [],
        errors: [],
    };
    if (!Array.isArray(names) || names.length === 0) {
        return {
            ...result,
            success: false,
            errors: [{ name: '', error: 'names must be a non-empty array' }],
        };
    }
    if (names.length > exports.MAX_ICON_NAMES) {
        return {
            ...result,
            success: false,
            errors: [{ name: '', error: `at most ${exports.MAX_ICON_NAMES} names per call` }],
        };
    }
    const valid = [];
    for (const raw of names) {
        const n = normalizeIconName(raw);
        if (n === null) {
            result.errors.push({
                name: String(raw)
                    .slice(0, 40)
                    .replace(/[^\x20-\x7e]/g, '?'),
                error: 'invalid icon name',
            });
        }
        else if (!valid.includes(n))
            valid.push(n);
    }
    // null until one base path has served an image; then only that path is used.
    let chosen = null;
    const one = async (name) => {
        const bases = chosen ? [chosen] : exports.ICON_BASE_PATHS;
        let lastRefusal = '';
        let sawNotFound = false;
        for (const base of bases) {
            const r = await fetcher(`${base}${name}.gif`);
            if (r.kind === 'ok') {
                const bad = checkGif(r.bytes);
                if (bad) {
                    lastRefusal = bad;
                    continue;
                }
                chosen = chosen ?? base;
                result.images.push({
                    name,
                    mime: 'image/gif',
                    base64: r.bytes.toString('base64'),
                });
                return;
            }
            if (r.kind === 'notfound')
                sawNotFound = true;
            else if (r.kind === 'refused')
                lastRefusal = r.reason;
            else {
                result.errors.push({ name, error: r.reason });
                return;
            }
        }
        if (sawNotFound || chosen)
            result.missing.push(name);
        else
            result.errors.push({ name, error: lastRefusal || 'not served' });
    };
    if (valid.length > 0) {
        await one(valid[0]);
        const rest = valid.slice(1);
        let next = 0;
        const worker = async () => {
            while (next < rest.length)
                await one(rest[next++]);
        };
        await Promise.all(Array.from({ length: Math.min(6, rest.length) }, worker));
    }
    if (chosen)
        result.base_path = chosen;
    result.success = result.errors.length === 0 || result.images.length > 0;
    result.images.sort((a, b) => a.name.localeCompare(b.name));
    result.missing.sort();
    return result;
}
/**
 * Build the real fetcher over an ADT connection: base URL + auth headers (and cookies, when the connection
 * keeps them) of the connection, raw bytes, no redirects, size cap. Never returns response bodies or headers.
 */
function connectionIconFetcher(connection) {
    const agent = new node_https_1.Agent({
        rejectUnauthorized: process.env.NODE_TLS_REJECT_UNAUTHORIZED === '1' ||
            (process.env.TLS_REJECT_UNAUTHORIZED === '1' &&
                process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0'),
    });
    return async (path) => {
        try {
            const base = String(await connection.getBaseUrl()).replace(/\/+$/, '');
            const headers = {
                Accept: 'image/gif, image/*;q=0.8',
            };
            if (typeof connection.getAuthHeaders === 'function') {
                Object.assign(headers, await connection.getAuthHeaders());
            }
            if (typeof connection.cookies === 'string' && connection.cookies) {
                headers.Cookie = connection.cookies;
            }
            const res = await axios_1.default.request({
                method: 'GET',
                url: `${base}${path}`,
                headers,
                responseType: 'arraybuffer',
                maxRedirects: 0,
                maxContentLength: exports.MAX_ICON_BYTES,
                timeout: 15000,
                httpsAgent: agent,
                validateStatus: () => true,
            });
            if (res.status === 404)
                return { kind: 'notfound' };
            if (res.status === 401 || res.status === 403) {
                return { kind: 'refused', reason: `HTTP ${res.status}` };
            }
            if (res.status >= 300 && res.status < 400) {
                return {
                    kind: 'refused',
                    reason: `HTTP ${res.status} (redirect not followed)`,
                };
            }
            if (res.status !== 200) {
                return { kind: 'error', reason: `HTTP ${res.status}` };
            }
            return { kind: 'ok', bytes: Buffer.from(res.data) };
        }
        catch (e) {
            const code = e?.code;
            return {
                kind: 'error',
                reason: code === 'ERR_BAD_RESPONSE'
                    ? 'image too large'
                    : `request failed${code ? ` (${code})` : ''}`,
            };
        }
    };
}
//# sourceMappingURL=iconImages.js.map