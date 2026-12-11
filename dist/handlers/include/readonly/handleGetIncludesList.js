"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleGetIncludesList = handleGetIncludesList;
const adtBlock_1 = require("../../../lib/adtBlock");
const clients_1 = require("../../../lib/clients");
const sourceBackend_1 = require("../../../lib/sourceBackend");
const utils_1 = require("../../../lib/utils");
const writeResultToFile_1 = require("../../../lib/writeResultToFile");
const handleGetProgFullCode_1 = require("../../program/readonly/handleGetProgFullCode");
exports.TOOL_DEFINITION = {
    name: 'GetIncludesList',
    available_in: ['onprem', 'cloud', 'legacy'],
    description: '[read-only] Recursively discover and list ALL include files within an ABAP program or include.',
    inputSchema: {
        type: 'object',
        properties: {
            object_name: {
                type: 'string',
                description: 'Name of the ABAP program or include',
            },
            object_type: {
                type: 'string',
                enum: ['PROG/P', 'PROG/I', 'FUGR', 'CLAS/OC'],
                description: 'ADT object type (e.g. PROG/P, PROG/I, FUGR, CLAS/OC)',
            },
            detailed: {
                type: 'boolean',
                description: 'If true, returns structured JSON with metadata and raw XML.',
                default: false,
            },
            timeout: {
                type: 'number',
                description: 'Timeout in ms for each ADT request.',
            },
        },
        required: ['object_name', 'object_type'],
    },
};
/**
 * Parses XML response to extract includes information
 * @param xmlData XML response data
 * @returns Array of include objects with name and node_id
 */
function parseIncludesFromXml(xmlData) {
    const includes = [];
    try {
        // Simple regex-based parsing for XML
        // Look for OBJECT_TYPE entries that contain "PROG/I" (includes)
        const objectTypeRegex = /<SEU_ADT_OBJECT_TYPE_INFO>(.*?)<\/SEU_ADT_OBJECT_TYPE_INFO>/gs;
        const matches = xmlData.match(objectTypeRegex);
        if (matches) {
            for (const match of matches) {
                // Check if this is an include type
                if (match.includes('<OBJECT_TYPE>PROG/I</OBJECT_TYPE>')) {
                    const nodeIdMatch = match.match(/<NODE_ID>(\d+)<\/NODE_ID>/);
                    const labelMatch = match.match(/<OBJECT_TYPE_LABEL>(.*?)<\/OBJECT_TYPE_LABEL>/);
                    if (nodeIdMatch && labelMatch) {
                        includes.push({
                            name: 'PROG/I',
                            node_id: nodeIdMatch[1],
                            label: labelMatch[1],
                        });
                    }
                }
            }
        }
    }
    catch (_error) {
        // console.warn('Error parsing XML for includes:', error);
    }
    return includes;
}
/**
 * Parses XML response to extract actual include names from node structure
 * @param xmlData XML response data
 * @returns Array of include names
 */
function parseIncludeNamesFromXml(xmlData) {
    const includeNames = [];
    try {
        // Look for SEU_ADT_REPOSITORY_OBJ_NODE entries with OBJECT_TYPE PROG/I
        const nodeRegex = /<SEU_ADT_REPOSITORY_OBJ_NODE>(.*?)<\/SEU_ADT_REPOSITORY_OBJ_NODE>/gs;
        const nodeMatches = xmlData.match(nodeRegex);
        if (nodeMatches) {
            for (const nodeMatch of nodeMatches) {
                // Check if this node is for includes (PROG/I)
                if (nodeMatch.includes('<OBJECT_TYPE>PROG/I</OBJECT_TYPE>')) {
                    // Extract the object name
                    const nameMatch = nodeMatch.match(/<OBJECT_NAME>([^<]+)<\/OBJECT_NAME>/);
                    if (nameMatch?.[1].trim()) {
                        const includeName = nameMatch[1].trim();
                        // Decode URL-encoded names if needed
                        const decodedName = decodeURIComponent(includeName);
                        includeNames.push(decodedName);
                    }
                }
            }
        }
        // If no nodes found, try alternative parsing for OBJECT_NAME tags
        if (includeNames.length === 0) {
            const objectNameRegex = /<OBJECT_NAME>([^<]+)<\/OBJECT_NAME>/g;
            let match = objectNameRegex.exec(xmlData);
            while (match !== null) {
                const name = match[1].trim();
                if (name && name.length > 0) {
                    const decodedName = decodeURIComponent(name);
                    includeNames.push(decodedName);
                }
                match = objectNameRegex.exec(xmlData);
            }
        }
    }
    catch (_error) {
        // console.warn('Error parsing XML for include names:', error);
    }
    return [...new Set(includeNames)]; // Remove duplicates
}
async function handleGetIncludesList(context, args) {
    const { connection, logger } = context;
    try {
        const { object_name, object_type, timeout, detailed } = args;
        if (!object_name ||
            typeof object_name !== 'string' ||
            object_name.trim() === '') {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'Parameter "object_name" (string) is required and cannot be empty.');
        }
        if (!object_type || typeof object_type !== 'string') {
            throw new utils_1.McpError(utils_1.ErrorCode.InvalidParams, 'Parameter "object_type" (string) is required.');
        }
        // Default timeout: 30 seconds
        const requestTimeout = timeout && typeof timeout === 'number' ? timeout : 30000;
        const isDetailed = detailed === true;
        // Pass object_type straight through as parentType
        const parentName = object_name.toUpperCase();
        const parentType = object_type;
        logger?.info(`Starting includes discovery for ${parentName} (${parentType}), detailed=${isDetailed}`);
        if ((0, adtBlock_1.getSourceBackend)() === 'odata') {
            return await includesViaDispatcher(context, args);
        }
        // Create AdtClient and get utilities
        const client = (0, clients_1.createAdtClient)(connection, logger);
        const utils = client.getUtils();
        // Step 1: Get root node structure to find includes node (with timeout)
        const rootResponse = await Promise.race([
            utils.fetchNodeStructure(parentType, parentName, '000000', // Root node
            true),
            new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout after ${requestTimeout}ms while fetching root node structure for ${object_name}`)), requestTimeout)),
        ]);
        // Step 2: Parse response to find includes node ID
        const includesInfo = parseIncludesFromXml(rootResponse.data);
        const includesNode = includesInfo.find((info) => info.name === 'PROG/I');
        if (!includesNode) {
            logger?.info(`No includes found in ${object_type} '${object_name}'`);
            // Return empty result if no includes node found
            return {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: `No includes found in ${object_type} '${object_name}'.`,
                    },
                ],
            };
        }
        // Step 3: Get includes list using the found node ID (with timeout)
        const includesResponse = await Promise.race([
            utils.fetchNodeStructure(parentType, parentName, includesNode.node_id, true),
            new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout after ${requestTimeout}ms while fetching includes list for ${object_name}`)), requestTimeout)),
        ]);
        // Step 4: Parse the includes response to extract include names
        const includeNames = parseIncludeNamesFromXml(includesResponse.data);
        if (isDetailed) {
            // Return detailed JSON response as text (for compatibility)
            const detailedResponse = {
                object_name: object_name,
                object_type: object_type,
                detailed: true,
                total_includes: includeNames.length,
                includes: includeNames,
                includes_node_info: includesNode,
            };
            const result = {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify(detailedResponse, null, 2),
                    },
                ],
            };
            if (args.filePath) {
                (0, writeResultToFile_1.writeResultToFile)(JSON.stringify(result, null, 2), args.filePath);
            }
            return result;
        }
        else {
            // Return minimal text response (original format)
            const responseData = includeNames.length > 0 ? includeNames.join('\n') : '';
            const plainResult = {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: responseData,
                    },
                ],
            };
            if (args.filePath) {
                (0, writeResultToFile_1.writeResultToFile)(responseData, args.filePath);
            }
            return plainResult;
        }
    }
    catch (error) {
        logger?.error(`Error getting includes list: ${error instanceof Error ? error.message : String(error)}`);
        return (0, utils_1.return_error)(error instanceof Error ? error : new Error(String(error)));
    }
}
/**
 * The SAP side cannot list the includes of an include, so follow the INCLUDE
 * statements of the sources (depth-first, the root itself not listed).
 */
async function followIncludes(context, root) {
    const seen = new Set();
    async function visit(name) {
        seen.add(name);
        let source;
        try {
            source = (await (0, sourceBackend_1.readSource)(context.connection, 'INCL', name)).source;
        }
        catch (error) {
            // a missing nested include stays listed; the root must exist
            if (seen.size > 1 && (0, sourceBackend_1.isSourceNotFound)(error))
                return;
            throw error;
        }
        for (const nested of (0, handleGetProgFullCode_1.findIncludes)(source)) {
            if (!seen.has(nested))
                await visit(nested);
        }
    }
    await visit(root.toUpperCase());
    return [...seen].slice(1);
}
/** Same answers as the ADT path; there is no node structure to report. */
async function includesViaDispatcher(context, args) {
    const { object_name, object_type, detailed, filePath } = args;
    const type = object_type.toUpperCase();
    if (type === 'CLAS/OC') {
        throw new Error('SAP_SOURCE_BACKEND=odata lists includes of programs and function groups only.');
    }
    const includes = type === 'PROG/I'
        ? await followIncludes(context, object_name)
        : await (0, sourceBackend_1.listIncludes)(context.connection, type === 'FUGR' ? 'FUGR' : 'PROG', object_name);
    if (!includes.length) {
        return {
            isError: false,
            content: [
                {
                    type: 'text',
                    text: `No includes found in ${object_type} '${object_name}'.`,
                },
            ],
        };
    }
    const text = detailed
        ? JSON.stringify({
            object_name,
            object_type,
            detailed: true,
            total_includes: includes.length,
            includes,
        }, null, 2)
        : includes.join('\n');
    const result = { isError: false, content: [{ type: 'text', text }] };
    if (filePath) {
        (0, writeResultToFile_1.writeResultToFile)(detailed ? JSON.stringify(result, null, 2) : text, filePath);
    }
    return result;
}
//# sourceMappingURL=handleGetIncludesList.js.map