/**
 * GetIconImages — read SAP classic icon bitmaps (GIF) from the system's MIME repository (read-only).
 *
 * Fetches only /sap/public/bc/icons/<name>.gif (or one of two fixed fallback ICF paths) for validated icon
 * names; see lib/iconImages.ts. Nothing is written to SAP. The bitmaps are SAP property: callers cache them
 * outside any repository.
 */

import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  connectionIconFetcher,
  fetchIconImages,
  MAX_ICON_NAMES,
} from '../../../lib/iconImages';
import {
  type AxiosResponse,
  return_error,
  return_response,
} from '../../../lib/utils';

export const TOOL_DEFINITION = {
  name: 'GetIconImages',
  available_in: ['onprem', 'legacy'] as const,
  description: `[read-only] Fetch SAP classic icon images (GIF, base64) from the system's MIME repository, e.g. s_b_okay or @B_OKAY@. Max ${MAX_ICON_NAMES} names per call, 64 KB per image. Returns { success, images:[{name,mime,base64}], missing, errors }.`,
  inputSchema: {
    type: 'object',
    properties: {
      names: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Icon file names (s_b_okay) or INTERNAL codes (@B_OKAY@). Letters, digits and underscore only.',
      },
    },
    required: ['names'],
  },
} as const;

export async function handleGetIconImages(
  context: HandlerContext,
  args: { names: string[] },
) {
  const { connection, logger } = context;
  try {
    const result = await fetchIconImages(
      args?.names,
      connectionIconFetcher(connection),
    );
    logger?.info(
      `GetIconImages: ${result.images.length} images, ${result.missing.length} missing, ${result.errors.length} errors`,
    );
    return return_response({
      data: JSON.stringify(result),
    } as AxiosResponse);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return return_error(new Error(msg));
  }
}
