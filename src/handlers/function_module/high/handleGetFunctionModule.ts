/**
 * GetFunctionModule Handler - Read ABAP FunctionModule via AdtClient
 *
 * Uses AdtClient.getFunctionModule().read() for high-level read operation.
 * Supports both active and inactive versions.
 */

import { getSourceBackend } from '../../../lib/adtBlock';
import { createAdtClient } from '../../../lib/clients';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import { isSourceNotFound, readSource } from '../../../lib/sourceBackend';
import {
  isFileOutput,
  OUTPUT_PARAM_DESCRIPTION,
  sourceFileName,
  writeSourceFile,
} from '../../../lib/sourceOutput';
import {
  type AxiosResponse,
  return_error,
  return_response,
} from '../../../lib/utils';

export const TOOL_DEFINITION = {
  name: 'GetFunctionModule',
  available_in: ['onprem', 'cloud', 'legacy'] as const,
  description:
    'Retrieve ABAP function module definition. Supports reading active or inactive version.',
  inputSchema: {
    type: 'object',
    properties: {
      function_module_name: {
        type: 'string',
        description: 'FunctionModule name (e.g., Z_MY_FUNCTIONMODULE).',
      },
      function_group_name: {
        type: 'string',
        description:
          'FunctionGroup name containing the function module (e.g., Z_MY_FUNCTIONGROUP).',
      },
      version: {
        type: 'string',
        enum: ['active', 'inactive'],
        description:
          '"active" (default) or "inactive" (saved, not yet activated).',
        default: 'active',
      },
      output: {
        type: 'string',
        enum: ['inline', 'file'],
        description: OUTPUT_PARAM_DESCRIPTION,
        default: 'inline',
      },
    },
    required: ['function_module_name', 'function_group_name'],
  },
} as const;

interface GetFunctionModuleArgs {
  function_module_name: string;
  function_group_name: string;
  version?: 'active' | 'inactive';
  output?: 'inline' | 'file';
}

/**
 * Main handler for GetFunctionModule MCP tool
 *
 * Uses AdtClient.getFunctionModule().read() - high-level read operation
 */
export async function handleGetFunctionModule(
  context: HandlerContext,
  args: GetFunctionModuleArgs,
) {
  const { connection, logger } = context;
  try {
    const {
      function_module_name,
      function_group_name,
      version = 'active',
    } = args as GetFunctionModuleArgs;

    // Validation
    if (!function_module_name || !function_group_name) {
      return return_error(
        new Error('function_module_name and function_group_name are required'),
      );
    }

    const odata = getSourceBackend() === 'odata';
    const functionModuleName = function_module_name.toUpperCase();
    const functionGroupName = function_group_name.toUpperCase();

    logger?.info(
      `Reading function module ${functionModuleName} in ${functionGroupName}, version: ${version}`,
    );

    try {
      let readResult: any;
      if (odata) {
        const read = await readSource(
          connection,
          'FUNC',
          functionModuleName,
          version,
        );
        // ADT answers 404 for a module outside the named group
        const group = read.function_group?.toUpperCase();
        if (group && group !== functionGroupName) {
          return return_error(
            new Error(`FunctionModule ${functionModuleName} not found.`),
          );
        }
        readResult = {
          readResult: { data: read.source, status: 200, statusText: 'OK' },
        };
      } else {
        readResult = await createAdtClient(connection, logger)
          .getFunctionModule()
          .read(
            { functionModuleName, functionGroupName },
            version as 'active' | 'inactive',
          );
      }

      if (!readResult || !readResult.readResult) {
        throw new Error(`FunctionModule ${functionModuleName} not found`);
      }

      // Extract data from read result
      let functionModuleData: string;
      if (typeof readResult.readResult.data === 'string') {
        functionModuleData = readResult.readResult.data;
      } else {
        try {
          functionModuleData = JSON.stringify(readResult.readResult.data);
        } catch {
          // Fallback for circular references (e.g. raw Axios response objects)
          functionModuleData = String(readResult.readResult.data);
        }
      }

      logger?.info(
        `✅ GetFunctionModule completed successfully: ${functionModuleName}`,
      );

      if (isFileOutput(args)) {
        const written = writeSourceFile(
          sourceFileName(functionModuleName, 'func', version),
          functionModuleData,
        );
        return return_response({
          data: JSON.stringify({
            success: true,
            function_module_name: functionModuleName,
            function_group_name: functionGroupName,
            version,
            output: 'file',
            ...written,
          }),
        } as AxiosResponse);
      }

      return return_response({
        data: JSON.stringify(
          {
            success: true,
            function_module_name: functionModuleName,
            function_group_name: functionGroupName,
            version,
            function_module_data: functionModuleData,
            status: readResult.readResult.status,
            status_text: readResult.readResult.statusText,
          },
          null,
          2,
        ),
      } as AxiosResponse);
    } catch (error: any) {
      logger?.error(
        `Error reading function module ${functionModuleName}: ${error?.message || error}`,
      );

      // Parse error message
      let errorMessage = `Failed to read function module: ${error.message || String(error)}`;

      if (error.response?.status === 404 || isSourceNotFound(error)) {
        errorMessage = `FunctionModule ${functionModuleName} not found.`;
      } else if (error.response?.status === 423) {
        errorMessage = `FunctionModule ${functionModuleName} is locked by another user.`;
      }

      return return_error(new Error(errorMessage));
    }
  } catch (error: any) {
    return return_error(error);
  }
}
