/**
 * GetInactiveObjects Handler - Retrieve list of inactive ABAP objects
 */

import { getSourceBackend } from '../../../lib/adtBlock';
import { createAdtClient } from '../../../lib/clients';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import { listInactiveViaOData } from '../../../lib/sourceWrite';
import { return_error, return_response } from '../../../lib/utils';

export const TOOL_DEFINITION = {
  name: 'GetInactiveObjects',
  available_in: ['onprem', 'cloud', 'legacy'] as const,
  description:
    '[read-only] Get a list of inactive ABAP objects — modified but not yet activated, pending activation. Shows classes, tables, CDS views, and other objects awaiting activation.',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
  },
} as const;

export async function handleGetInactiveObjects(
  context: HandlerContext,
  _params: any,
) {
  const { connection, logger } = context;
  try {
    logger?.info('Retrieving inactive objects...');
    const result =
      getSourceBackend() === 'odata'
        ? { objects: await listInactiveViaOData(connection) }
        : await createAdtClient(connection).getUtils().getInactiveObjects();

    return return_response({
      data: JSON.stringify(
        {
          success: true,
          count: result.objects.length,
          objects: result.objects,
        },
        null,
        2,
      ),
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {} as any,
    });
  } catch (error: any) {
    logger?.error('Error retrieving inactive objects:', error);
    return return_error(error);
  }
}
