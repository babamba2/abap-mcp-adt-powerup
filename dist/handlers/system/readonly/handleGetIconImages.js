"use strict";
/**
 * GetIconImages — read SAP classic icon bitmaps (GIF) from the system's MIME repository (read-only).
 *
 * Fetches only /sap/public/bc/icons/<name>.gif (or one of two fixed fallback ICF paths) for validated icon
 * names; see lib/iconImages.ts. Nothing is written to SAP. The bitmaps are SAP property: callers cache them
 * outside any repository.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOOL_DEFINITION = void 0;
exports.handleGetIconImages = handleGetIconImages;
const iconImages_1 = require("../../../lib/iconImages");
const utils_1 = require("../../../lib/utils");
exports.TOOL_DEFINITION = {
    name: 'GetIconImages',
    available_in: ['onprem', 'legacy'],
    description: `[read-only] Fetch SAP classic icon images (GIF, base64) from the system's MIME repository, e.g. s_b_okay or @B_OKAY@. Max ${iconImages_1.MAX_ICON_NAMES} names per call, 64 KB per image. Returns { success, images:[{name,mime,base64}], missing, errors }.`,
    inputSchema: {
        type: 'object',
        properties: {
            names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Icon file names (s_b_okay) or INTERNAL codes (@B_OKAY@). Letters, digits and underscore only.',
            },
        },
        required: ['names'],
    },
};
async function handleGetIconImages(context, args) {
    const { connection, logger } = context;
    try {
        const result = await (0, iconImages_1.fetchIconImages)(args?.names, (0, iconImages_1.connectionIconFetcher)(connection));
        logger?.info(`GetIconImages: ${result.images.length} images, ${result.missing.length} missing, ${result.errors.length} errors`);
        return (0, utils_1.return_response)({
            data: JSON.stringify(result),
        });
    }
    catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return (0, utils_1.return_error)(new Error(msg));
    }
}
//# sourceMappingURL=handleGetIconImages.js.map