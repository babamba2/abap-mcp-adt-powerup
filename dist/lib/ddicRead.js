"use strict";
/**
 * ReadDataElement / ReadDomain / ReadTable / ReadStructure without ADT (odata
 * mode, ECC and S/4HANA): the DDIC read bridge, in the Read* answer shape.
 * source_code holds the bridge JSON; there is no ADT metadata XML.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.readDdicViaBridge = readDdicViaBridge;
const utils_1 = require("./utils");
async function readDdicViaBridge(connection, read, nameKey, name, version) {
    const objectName = name.toUpperCase();
    const bridge = await read(connection, {
        name: objectName,
        version: version === 'inactive' ? 'I' : 'A',
    });
    if (bridge.subrc !== 0) {
        return (0, utils_1.return_error)(new Error(bridge.message || `${objectName} could not be read`));
    }
    return (0, utils_1.return_response)({
        data: JSON.stringify({
            success: true,
            [nameKey]: objectName,
            version,
            source_code: JSON.stringify(bridge.result),
            metadata: null,
        }, null, 2),
    });
}
//# sourceMappingURL=ddicRead.js.map