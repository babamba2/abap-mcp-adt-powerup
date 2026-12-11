/**
 * UpdateFunctionModule Handler - Update Existing ABAP Function Module Source Code
 *
 * Uses FunctionModuleBuilder from @babamba2/mcp-abap-adt-clients for all operations.
 * Session and lock management handled internally by builder.
 *
 * Workflow: validate -> lock -> update -> check -> unlock -> (activate)
 */

import { getSourceBackend } from '../../../lib/adtBlock';
import { createAdtClient } from '../../../lib/clients';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  assertNoCheckErrors,
  runSyntaxCheck,
} from '../../../lib/preCheckBeforeActivation';
import { saveViaOData } from '../../../lib/sourceWrite';
import { return_error, return_response } from '../../../lib/utils';

export const TOOL_DEFINITION = {
  name: 'UpdateFunctionModule',
  available_in: ['onprem', 'cloud', 'legacy'] as const,
  description:
    'Update source code of an existing ABAP function module. Locks the function module, uploads new source code, and unlocks. Optionally activates after update. Use this to modify existing function modules without re-creating metadata.',
  inputSchema: {
    type: 'object',
    properties: {
      function_group_name: {
        type: 'string',
        description:
          'Function group name containing the function module (e.g., ZOK_FG_MCP01).',
      },
      function_module_name: {
        type: 'string',
        description:
          'Function module name (e.g., Z_TEST_FM_MCP01). Function module must already exist.',
      },
      source_code: {
        type: 'string',
        description:
          'Complete ABAP function module source code. Must include FUNCTION statement with parameters and ENDFUNCTION. Example:\n\nFUNCTION Z_TEST_FM\n  IMPORTING\n    VALUE(iv_input) TYPE string\n  EXPORTING\n    VALUE(ev_output) TYPE string.\n  \n  ev_output = iv_input.\nENDFUNCTION.',
      },
      transport_request: {
        type: 'string',
        description:
          'Transport request number (e.g., E19K905635). Required for transportable function modules. For local objects ($TMP package) this can be omitted — the handler defaults to "local".',
      },
      activate: {
        type: 'boolean',
        description:
          'Activate function module after source update. Default: false. Set to true to activate immediately.',
      },
    },
    required: ['function_group_name', 'function_module_name', 'source_code'],
  },
} as const;

interface UpdateFunctionModuleArgs {
  function_group_name: string;
  function_module_name: string;
  source_code: string;
  transport_request?: string;
  activate?: boolean;
}

/**
 * Main handler for UpdateFunctionModule MCP tool
 *
 * Uses FunctionModuleBuilder from @babamba2/mcp-abap-adt-clients for all operations
 * Session and lock management handled internally by builder
 */
export async function handleUpdateFunctionModule(
  context: HandlerContext,
  args: UpdateFunctionModuleArgs,
): Promise<any> {
  const { connection, logger } = context;
  try {
    // Validate inputs
    if (!args.function_module_name || args.function_module_name.length > 30) {
      return return_error(
        new Error(
          'Function module name is required and must not exceed 30 characters',
        ),
      );
    }
    if (!args.function_group_name || args.function_group_name.length > 30) {
      return return_error(
        new Error(
          'Function group name is required and must not exceed 30 characters',
        ),
      );
    }
    if (!args.source_code) {
      return return_error(new Error('Source code is required'));
    }

    // Get connection from session context (set by ProtocolHandler)
    // Connection is managed and cached per session, with proper token refresh via AuthBroker
    const functionGroupName = args.function_group_name.toUpperCase();
    const functionModuleName = args.function_module_name.toUpperCase();

    logger?.info(
      `Starting function module source update: ${functionModuleName} in ${functionGroupName}`,
    );

    try {
      if (getSourceBackend() === 'odata') {
        const saved = await saveViaOData(connection, {
          type: 'FUNC',
          name: functionModuleName,
          functionGroup: functionGroupName,
          source: args.source_code,
          transport: args.transport_request,
          activate: args.activate === true,
          baseHash: (args as any).base_sha256,
        });
        return return_response({
          data: JSON.stringify(
            {
              ...saved,
              function_module_name: functionModuleName,
              function_group_name: functionGroupName,
            },
            null,
            2,
          ),
          status: 200,
          statusText: 'OK',
          headers: {},
          config: {} as any,
        });
      }

      const client = createAdtClient(connection);
      const shouldActivate = args.activate === true;
      // Default to 'local' when caller omits transport_request — consistent with
      // UpdateFunctionGroup/UpdateClass behavior for $TMP objects. Transportable
      // packages will still fail at ADT with a clear "transport required" error.
      const effectiveTransport = args.transport_request ?? 'local';

      // Execute operation chain: lock -> update -> check -> unlock -> (activate)
      let lockHandle: string | undefined;
      let checkWarnings: Array<{
        type: string;
        text: string;
        line?: string | number;
      }> = [];
      try {
        lockHandle = await client.getFunctionModule().lock({
          functionModuleName,
          functionGroupName,
        });
        await client.getFunctionModule().update(
          {
            functionModuleName,
            functionGroupName,
            sourceCode: args.source_code,
            transportRequest: effectiveTransport,
          },
          { lockHandle },
        );
        // Post-write syntax check on the staged inactive version.
        // Surfaces ALL compile errors with line numbers via assertNoCheckErrors.
        const checkResult = await runSyntaxCheck(
          { connection, logger },
          {
            kind: 'functionModule',
            name: functionModuleName,
            functionGroupName,
          },
        );
        assertNoCheckErrors(checkResult, 'Function module', functionModuleName);
        checkWarnings = checkResult.warnings;
      } finally {
        // Always unlock if we got a lock handle
        if (lockHandle) {
          try {
            await client
              .getFunctionModule()
              .unlock({ functionModuleName, functionGroupName }, lockHandle);
          } catch (unlockError: any) {
            logger?.warn(
              `Failed to unlock function module ${functionModuleName}: ${unlockError?.message || unlockError}`,
            );
          }
        }
      }

      // Activate if requested (after unlock)
      if (shouldActivate) {
        await client.getFunctionModule().activate({
          functionModuleName,
          functionGroupName,
        });
      }

      logger?.info(
        `✅ UpdateFunctionModule completed successfully: ${functionModuleName}`,
      );

      const result = {
        success: true,
        function_module_name: functionModuleName,
        function_group_name: functionGroupName,
        transport_request: effectiveTransport,
        activated: shouldActivate,
        message: `Function module ${functionModuleName} source code updated successfully${shouldActivate ? ' and activated' : ''}`,
        check_warnings: checkWarnings.length > 0 ? checkWarnings : undefined,
      };

      return return_response({
        data: JSON.stringify(result, null, 2),
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {} as any,
      });
    } catch (error: any) {
      // PreCheck syntax-check failures carry full structured diagnostics —
      // forward them as-is so the caller sees every error with line numbers.
      if (error?.isPreCheckFailure) {
        logger?.error(
          `Error updating function module ${functionModuleName}: ${error.message}`,
        );
        return return_error(error);
      }

      logger?.error(
        `Error updating function module source ${functionModuleName}: ${error?.message || error}`,
      );

      let errorMessage = error.response?.data
        ? typeof error.response.data === 'string'
          ? error.response.data
          : JSON.stringify(error.response.data)
        : error.message || String(error);

      if (error.response?.status === 404) {
        errorMessage = `Function module ${functionModuleName} not found in group ${functionGroupName}.`;
      } else if (error.response?.status === 423) {
        errorMessage = `Function module ${functionModuleName} is locked by another user or lock handle is invalid.`;
      } else if (error.response?.status === 400 && !args.transport_request) {
        errorMessage = `Update failed for ${functionModuleName}. The object may be assigned to a transport request. Pass transport_request explicitly.`;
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
          // Keep original error message if XML parsing fails
        }
      }

      return return_error(
        new Error(`Failed to update function module source: ${errorMessage}`),
      );
    }
  } catch (error: any) {
    return return_error(error);
  }
}
