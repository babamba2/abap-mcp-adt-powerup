"use strict";
/**
 * Creating, saving and activating CDS / RAP sources with
 * SAP_SOURCE_BACKEND=odata (S/4HANA only, experimental): dispatcher action
 * SOURCE → ZMCP_ADT_SOURCE action WRITE_CDS → ZMCP_ADT_SOURCE_WRITE_CDS.
 * Lock, checks and commit happen inside each SAP call.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ODATA_CDS_TYPES = void 0;
exports.activateCds = activateCds;
exports.readCds = readCds;
exports.readCdsViaOData = readCdsViaOData;
exports.createSrvbViaOData = createSrvbViaOData;
exports.publishSrvbViaOData = publishSrvbViaOData;
exports.createCdsViaOData = createCdsViaOData;
exports.saveCdsViaOData = saveCdsViaOData;
const sourceWrite_1 = require("./sourceWrite");
const utils_1 = require("./utils");
/** ADT object type (or short form) → type of ZMCP_ADT_SOURCE_WRITE_CDS. */
exports.ODATA_CDS_TYPES = {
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
const call = (connection, op, params) => (0, sourceWrite_1.callWrite)(connection, op, params, 'WRITE_CDS');
function activateCds(connection, objects, 
/** required by SAP for objects outside $ packages */
transport) {
    return call(connection, 'ACTIVATE', {
        transport: transport ?? '',
        objects: objects.map((o) => ({
            type: o.type,
            name: o.name.toUpperCase(),
        })),
    });
}
function answer(body) {
    return (0, utils_1.return_response)({
        data: JSON.stringify({ endpoint: 'odata', ...body }, null, 2),
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
    });
}
async function activateWritten(connection, type, name, done, transport) {
    try {
        const { result } = await activateCds(connection, [{ type, name }], transport);
        return result.warnings;
    }
    catch (error) {
        throw new Error(`${name}: ${done}, but activation failed. ${error?.message || error}`);
    }
}
/**
 * Newest saved source (inactive when requested and there is one, else the
 * active one). A service binding answers its properties as JSON text.
 */
async function readCds(connection, type, name, version = 'active') {
    const { result } = await call(connection, 'READ', {
        type,
        name: name.toUpperCase(),
        version: version === 'inactive' ? 'I' : 'A',
    });
    // never hand out an unreadable answer as an empty source
    if (!result.data) {
        throw new Error(`${name.toUpperCase()}: the read returned no data`);
    }
    return {
        source: result.data.replace(/\r?\n/g, '\r\n'),
        version: result.version === 'I' ? 'inactive' : 'active',
    };
}
/** Tool answer of a Get* / Read* handler. */
async function readCdsViaOData(connection, type, nameKey, name, version, dataKey) {
    try {
        const read = await readCds(connection, type, name, version);
        return answer({
            success: true,
            [nameKey]: name.toUpperCase(),
            version: read.version,
            [dataKey]: type === 'SRVB' ? JSON.parse(read.source) : read.source,
            metadata: null,
        });
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
async function createSrvbViaOData(connection, args) {
    try {
        if (!args?.service_binding_name ||
            !args.service_definition_name ||
            !args.package_name) {
            throw new Error('service_binding_name, service_definition_name and package_name are required');
        }
        const name = args.service_binding_name.trim().toUpperCase();
        const typed = args.binding_type === 'ODataV2' ? 'V2' : 'V4';
        const version = args.service_binding_version?.trim().toUpperCase() || typed;
        if ((version !== 'V2' && version !== 'V4') ||
            (args.binding_type && version !== typed)) {
            throw new Error(`service_binding_version ${args.service_binding_version} must be V2 or V4 and match binding_type. Nothing changed`);
        }
        const activate = args.activate !== false;
        const { result } = await call(connection, 'CREATE', {
            type: 'SRVB',
            name,
            package: args.package_name.trim().toUpperCase(),
            transport: args.transport_request ?? '',
            description: (args.description || name).trim(),
            service_definition: args.service_definition_name.trim().toUpperCase(),
            service_name: (args.service_name || name).trim().toUpperCase(),
            service_version: (args.service_version || '0001').trim(),
            binding_version: version,
            // web API, the default of the ADT create
            category: '1',
        });
        const warnings = activate
            ? await activateWritten(connection, 'SRVB', name, 'the service binding IS created', args.transport_request)
            : [];
        return answer({
            success: true,
            service_binding_name: name,
            binding_type: version === 'V2' ? 'ODataV2' : 'ODataV4',
            transport_request: result.korrnum || undefined,
            activated: activate,
            published: false,
            check_warnings: result.warnings.length ? result.warnings : undefined,
            activation_warnings: warnings.length ? warnings : undefined,
            message: `${name} created${activate ? ' and activated' : ' (not activated)'}; not published`,
        });
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
/** Local publish / unpublish of an OData V4 service binding. */
async function publishSrvbViaOData(connection, args) {
    try {
        const name = args?.service_binding_name?.trim().toUpperCase();
        const desired = args?.desired_publication_state;
        if (!name) {
            throw new Error('service_binding_name is required');
        }
        if (desired !== 'published' && desired !== 'unpublished') {
            throw new Error('desired_publication_state must be published or unpublished (read the state with GetServiceBinding). Nothing changed');
        }
        if (args.service_type === 'ODataV2') {
            throw new Error('SAP_SOURCE_BACKEND=odata: publishing an OData V2 binding is not supported. Nothing changed');
        }
        const { result } = await call(connection, desired === 'published' ? 'PUBLISH' : 'UNPUBLISH', { type: 'SRVB', name });
        if (result.published !== (desired === 'published')) {
            throw new Error(`${name}: the publication state was not confirmed`);
        }
        return answer({
            success: true,
            service_binding_name: name,
            publication_state: desired,
            changed: result.changed === true,
            message: result.changed
                ? `${name} is now ${desired}`
                : `${name} was already ${desired}`,
        });
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
async function createCdsViaOData(connection, args) {
    try {
        if (!args.name || !args.packageName) {
            throw new Error('Object name and package_name are required');
        }
        const name = args.name.toUpperCase();
        const { result } = await call(connection, 'CREATE', {
            type: args.type,
            name,
            package: args.packageName.toUpperCase(),
            transport: args.transport ?? '',
            description: args.description || name,
            source: (args.source ?? '').replace(/\r\n/g, '\n'),
            implementation_type: args.implementationType ?? '',
        });
        const warnings = args.activate
            ? await activateWritten(connection, args.type, name, 'the object IS created as inactive version', args.transport)
            : [];
        return answer({
            success: true,
            name,
            type: args.type,
            package_name: args.packageName.toUpperCase(),
            transport_request: result.korrnum || undefined,
            activated: args.activate,
            check_warnings: result.warnings.length ? result.warnings : undefined,
            activation_warnings: warnings.length ? warnings : undefined,
            message: args.activate
                ? `${name} created and activated`
                : `${name} created as inactive version (not activated)`,
        });
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
async function saveCdsViaOData(connection, args) {
    try {
        if (!args.name || !args.source) {
            throw new Error('Object name and source are required');
        }
        const name = args.name.toUpperCase();
        // the base the write is compared with, computed by the same SAP read
        const { result: base } = await call(connection, 'READ', {
            type: args.type,
            name,
        });
        if (!base.hash) {
            throw new Error(`${name}: no hash returned by the read. Nothing changed.`);
        }
        const { result } = await call(connection, 'SAVE', {
            type: args.type,
            name,
            source: args.source.replace(/\r\n/g, '\n'),
            base_hash: base.hash,
            transport: args.transport ?? '',
        });
        const warnings = args.activate
            ? await activateWritten(connection, args.type, name, 'the new source IS saved as inactive version and the active version is unchanged', args.transport)
            : [];
        return answer({
            success: true,
            name,
            type: args.type,
            transport_request: result.korrnum || undefined,
            activated: args.activate,
            activation_warnings: warnings.length ? warnings : undefined,
            message: args.activate
                ? `${name} saved and activated`
                : `${name} saved as inactive version (not activated)`,
        });
    }
    catch (error) {
        return (0, utils_1.return_error)(error);
    }
}
//# sourceMappingURL=cdsWrite.js.map