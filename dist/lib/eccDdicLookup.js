"use strict";
/**
 * ECC (BASIS < 7.50) lookups that reuse the DDIC read bridge where ADT has no
 * endpoint: SE11 views (DD02L class VIEW) and GetTypeInfo.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isEccSystem = isEccSystem;
exports.oldFunctionModuleHint = oldFunctionModuleHint;
exports.readEccDdicView = readEccDdicView;
exports.readEccTypeInfo = readEccTypeInfo;
const rfcBackend_1 = require("./rfcBackend");
function isEccSystem() {
    return process.env.SAP_VERSION?.toUpperCase() === 'ECC';
}
/** An FM installed before MERGE / ALTER_FIELDS rejects the action. */
function oldFunctionModuleHint(error) {
    return /Unknown action/i.test(String(error?.message ?? error))
        ? ' The ZMCP_ADT_DDIC_* function module on this system is older: reinstall it (/sc4sap:setup). Nothing was changed.'
        : '';
}
/** A bridge that cannot answer leaves the ADT lookups as before. */
async function ask(read, connection, params) {
    try {
        return await read(connection, params);
    }
    catch {
        return null;
    }
}
/** The SE11 view definition, or null when the name is not a DDIC view. */
async function readEccDdicView(connection, name, version) {
    const answer = await ask(rfcBackend_1.callDdicTablRead, connection, {
        name: name.toUpperCase(),
        version: version === 'inactive' ? 'I' : 'A',
    });
    if (answer?.subrc !== 0 || answer.result?.tabclass !== 'VIEW')
        return null;
    return answer.result;
}
/** Domain, data element, then table / structure. Null when none has the name. */
async function readEccTypeInfo(connection, name) {
    const lookups = [
        ['domain', rfcBackend_1.callDdicDomaRead],
        ['data_element', rfcBackend_1.callDdicDtelRead],
        ['structure', rfcBackend_1.callDdicTablRead],
    ];
    for (const [objectType, read] of lookups) {
        const answer = await ask(read, connection, {
            name: name.toUpperCase(),
            version: 'A',
        });
        if (answer?.subrc === 0) {
            return { objectType, ...answer.result };
        }
    }
    return null;
}
//# sourceMappingURL=eccDdicLookup.js.map