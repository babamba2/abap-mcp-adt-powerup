/**
 * DeleteDataElement Handler - Delete ABAP Data Element via AdtClient
 *
 * Uses AdtClient.getDataElement().delete() for high-level delete operation.
 * Includes deletion check before actual deletion.
 */

import { createAdtClient } from '../../../lib/clients';
import { usesDdicBridge } from '../../../lib/ddicDispatch';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  callDdicDtel,
  eccBridgePath,
  eccBridgeVia,
} from '../../../lib/rfcBackend';
import {
  type AxiosResponse,
  return_error,
  return_response,
} from '../../../lib/utils';

export const TOOL_DEFINITION = {
  name: 'DeleteDataElement',
  available_in: ['onprem', 'cloud'] as const,
  description:
    'Delete an ABAP data element from the SAP system. Includes deletion check before actual deletion. Transport request optional for $TMP objects.',
  inputSchema: {
    type: 'object',
    properties: {
      data_element_name: {
        type: 'string',
        description: 'Data element name (e.g., Z_MY_DATA_ELEMENT).',
      },
      transport_request: {
        type: 'string',
        description:
          'Transport request. Required unless the object is local ($TMP).',
      },
    },
    required: ['data_element_name'],
  },
} as const;

interface DeleteDataElementArgs {
  data_element_name: string;
  transport_request?: string;
}

/**
 * Main handler for DeleteDataElement MCP tool
 *
 * Uses AdtClient.getDataElement().delete() - high-level delete operation with deletion check
 */
export async function handleDeleteDataElement(
  context: HandlerContext,
  args: DeleteDataElementArgs,
) {
  const { connection, logger } = context;
  try {
    const { data_element_name, transport_request } =
      args as DeleteDataElementArgs;

    // Validation
    if (!data_element_name) {
      return return_error(new Error('data_element_name is required'));
    }

    const dataElementName = data_element_name.toUpperCase();

    // ECC fallback — see handleCreateDataElement.
    if (usesDdicBridge()) {
      return handleDeleteDataElementEcc(
        context,
        dataElementName,
        transport_request,
      );
    }

    const client = createAdtClient(connection, logger);

    logger?.info(`Starting data element deletion: ${dataElementName}`);

    try {
      // Delete data element using AdtClient (includes deletion check)
      const dataElementObject = client.getDataElement();
      const deleteResult = await dataElementObject.delete({
        dataElementName,
        transportRequest: transport_request,
      });

      if (!deleteResult || !deleteResult.deleteResult) {
        throw new Error(
          `Delete did not return a response for data element ${dataElementName}`,
        );
      }

      logger?.info(
        `✅ DeleteDataElement completed successfully: ${dataElementName}`,
      );

      return return_response({
        data: JSON.stringify(
          {
            success: true,
            data_element_name: dataElementName,
            transport_request: transport_request || null,
            message: `Data element ${dataElementName} deleted successfully.`,
          },
          null,
          2,
        ),
      } as AxiosResponse);
    } catch (error: any) {
      logger?.error(
        `Error deleting data element ${dataElementName}: ${error?.message || error}`,
      );

      // Parse error message
      let errorMessage = `Failed to delete data element: ${error.message || String(error)}`;

      if (error.response?.status === 404) {
        errorMessage = `Data element ${dataElementName} not found. It may already be deleted.`;
      } else if (error.response?.status === 423) {
        errorMessage = `Data element ${dataElementName} is locked by another user. Cannot delete.`;
      } else if (error.response?.status === 400) {
        errorMessage = `Bad request. Check if transport request is required and valid.`;
      } else if (
        error.response?.data &&
        typeof error.response.data === 'string'
      ) {
        try {
          const { XMLParser } = require('fast-xml-parser');
          const parser = new XMLParser({
            ignoreAttributes: false,
            attributeNamePrefix: '@_',
          });
          const errorData = parser.parse(error.response.data);
          const errorMsg =
            errorData['exc:exception']?.message?.['#text'] ||
            errorData['exc:exception']?.message;
          if (errorMsg) {
            errorMessage = `SAP Error: ${errorMsg}`;
          }
        } catch (_parseError) {
          // Ignore parse errors
        }
      }

      return return_error(new Error(errorMessage));
    }
  } catch (error: any) {
    return return_error(error);
  }
}

/** ECC fallback for DeleteDataElement via ZMCP_ADT_DDIC_DTEL action='DELETE'. */
async function handleDeleteDataElementEcc(
  context: HandlerContext,
  dataElementName: string,
  transportRequest: string | undefined,
) {
  const { connection, logger } = context;
  try {
    logger?.info(
      `ECC: deleting data element ${dataElementName} via ZMCP_ADT_DDIC_DTEL`,
    );

    await callDdicDtel(connection, 'DELETE', {
      name: dataElementName,
      transport: transportRequest,
    });

    logger?.info(`✅ DeleteDataElement (ECC) completed: ${dataElementName}`);

    return return_response({
      data: JSON.stringify(
        {
          success: true,
          data_element_name: dataElementName,
          transport_request: transportRequest || null,
          message: `Data element ${dataElementName} deleted successfully (ECC fallback via ${eccBridgeVia()}).`,
          path: eccBridgePath(),
        },
        null,
        2,
      ),
    } as AxiosResponse);
  } catch (error: any) {
    logger?.error(
      `ECC DeleteDataElement error for ${dataElementName}: ${error?.message || error}`,
    );
    return return_error(
      new Error(
        `Failed to delete data element ${dataElementName} (ECC fallback): ${error?.message || String(error)}`,
      ),
    );
  }
}
