/**
 * GetProgram Handler - Read ABAP Program via AdtClient
 *
 * Uses AdtClient.getProgram().read() for high-level read operation.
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
  name: 'GetProgram',
  available_in: ['onprem', 'legacy'] as const,
  description:
    'Retrieve ABAP program definition. Supports reading active or inactive version.',
  inputSchema: {
    type: 'object',
    properties: {
      program_name: {
        type: 'string',
        description: 'Program name (e.g., Z_MY_PROGRAM).',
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
    required: ['program_name'],
  },
} as const;

interface GetProgramArgs {
  program_name: string;
  version?: 'active' | 'inactive';
  output?: 'inline' | 'file';
}

/**
 * Main handler for GetProgram MCP tool
 *
 * Uses AdtClient.getProgram().read() - high-level read operation
 */
export async function handleGetProgram(
  context: HandlerContext,
  args: GetProgramArgs,
) {
  const { connection, logger } = context;
  try {
    const { program_name, version = 'active' } = args as GetProgramArgs;

    // Validation
    if (!program_name) {
      return return_error(new Error('program_name is required'));
    }

    const odata = getSourceBackend() === 'odata';
    const programName = program_name.toUpperCase();

    logger?.info(`Reading program ${programName}, version: ${version}`);

    try {
      const readResult = odata
        ? {
            readResult: {
              data: (await readSource(connection, 'PROG', programName, version))
                .source,
              status: 200,
              statusText: 'OK',
            },
          }
        : await createAdtClient(connection, logger)
            .getProgram()
            .read({ programName }, version as 'active' | 'inactive');

      if (!readResult || !readResult.readResult) {
        throw new Error(`Program ${programName} not found`);
      }

      // Extract data from read result
      const programData =
        typeof readResult.readResult.data === 'string'
          ? readResult.readResult.data
          : JSON.stringify(readResult.readResult.data);

      logger?.info(`✅ GetProgram completed successfully: ${programName}`);

      if (isFileOutput(args)) {
        const written = writeSourceFile(
          sourceFileName(programName, 'prog', version),
          programData,
        );
        return return_response({
          data: JSON.stringify({
            success: true,
            program_name: programName,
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
            program_name: programName,
            version,
            program_data: programData,
            status: readResult.readResult.status,
            status_text: readResult.readResult.statusText,
          },
          null,
          2,
        ),
      } as AxiosResponse);
    } catch (error: any) {
      logger?.error(
        `Error reading program ${programName}: ${error?.message || error}`,
      );

      // Parse error message
      let errorMessage = `Failed to read program: ${error.message || String(error)}`;

      if (error.response?.status === 404 || isSourceNotFound(error)) {
        errorMessage = `Program ${programName} not found.`;
      } else if (error.response?.status === 423) {
        errorMessage = `Program ${programName} is locked by another user.`;
      }

      return return_error(new Error(errorMessage));
    }
  } catch (error: any) {
    return return_error(error);
  }
}
