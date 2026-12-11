"use strict";
/**
 * Source backend selector and ADT block.
 *
 * SAP_SOURCE_BACKEND = 'adt' (default) | 'odata'. In odata mode no request to
 * /sap/bc/adt may leave the process. The block is installed on the connection
 * classes themselves, so it covers every connection whoever creates it:
 * makeAdtRequest, fetchCsrfToken and the axios instance (all HTTP traffic of
 * a connection) are refused, and connect() (discovery + CSRF) does nothing.
 *
 * The value is read on every call, so ReloadProfile takes effect at once.
 * There is no automatic fallback in either direction.
 *
 * Keep this module free of other lib imports: lib/utils.ts imports it.
 */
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
exports.getSourceBackend = getSourceBackend;
exports.isAdtAllowed = isAdtAllowed;
exports.assertAdtRequestAllowed = assertAdtRequestAllowed;
const connectionLib = __importStar(require("@babamba2/mcp-abap-connection"));
const SETTING = 'SAP_SOURCE_BACKEND';
function rawValue() {
    return (process.env[SETTING] ?? '').trim().toLowerCase();
}
function getSourceBackend() {
    const v = rawValue();
    if (v === '' || v === 'adt')
        return 'adt';
    if (v === 'odata')
        return 'odata';
    throw new Error(`${SETTING} must be 'adt' | 'odata' (got '${v}'). Default is 'adt'. ` +
        'Set it in the profile settings.');
}
/** False for 'odata' and for an invalid value (fail closed, never throws). */
function isAdtAllowed() {
    const v = rawValue();
    return v === '' || v === 'adt';
}
function blockedKind(url) {
    let path = String(url ?? '');
    try {
        path = new URL(path, 'http://local').pathname;
        path = decodeURIComponent(path);
    }
    catch {
        // keep what could be parsed
    }
    path = path.replace(/\/{2,}/g, '/').toLowerCase();
    if (path.includes('/sap/bc/adt'))
        return 'ADT';
    if (path.includes('/sap/bc/soap'))
        return 'SOAP RFC';
    return undefined;
}
/** Throws on an ADT or SOAP RFC URL when the source backend is not 'adt'. */
function assertAdtRequestAllowed(url) {
    if (isAdtAllowed())
        return;
    const kind = blockedKind(url);
    if (!kind)
        return;
    getSourceBackend(); // an invalid value reports itself
    throw new Error(`${SETTING}=odata: ${kind} request blocked (${String(url)}). ` +
        `This tool needs ${kind}, which this profile does not allow. ` +
        `There is no automatic fallback; only the ${SETTING} setting of the profile changes this.`);
}
const PATCHED = Symbol.for('mcp-abap-adt.adtBlock');
function wrap(proto, name, make) {
    if (!Object.hasOwn(proto, name))
        return;
    const original = proto[name];
    if (typeof original !== 'function' || original[PATCHED])
        return;
    const wrapped = make(original);
    wrapped[PATCHED] = true;
    proto[name] = wrapped;
}
const guardedInstances = new WeakSet();
function installAdtBlock() {
    const lib = connectionLib;
    for (const cls of [
        lib.BaseAbapConnection,
        lib.JwtAbapConnection,
        lib.SamlAbapConnection,
        lib.RfcAbapConnection,
    ]) {
        // each class and the shared abstract class above it (absent in a mock)
        let proto = cls?.prototype;
        while (proto && proto !== Object.prototype) {
            wrap(proto, 'connect', (original) => async function (...args) {
                if (!isAdtAllowed())
                    return;
                return original.apply(this, args);
            });
            wrap(proto, 'makeAdtRequest', (original) => async function (...args) {
                assertAdtRequestAllowed(args[0]?.url);
                return original.apply(this, args);
            });
            wrap(proto, 'fetchCsrfToken', (original) => async function (...args) {
                // whatever URL it is given, it fetches from ADT discovery
                assertAdtRequestAllowed('/sap/bc/adt/discovery');
                return original.apply(this, args);
            });
            wrap(proto, 'getAxiosInstance', (original) => function (...args) {
                const instance = original.apply(this, args);
                if (instance?.interceptors && !guardedInstances.has(instance)) {
                    guardedInstances.add(instance);
                    instance.interceptors.request.use((config) => {
                        assertAdtRequestAllowed(config.url);
                        return config;
                    });
                }
                return instance;
            });
            proto = Object.getPrototypeOf(proto);
        }
    }
}
installAdtBlock();
//# sourceMappingURL=adtBlock.js.map