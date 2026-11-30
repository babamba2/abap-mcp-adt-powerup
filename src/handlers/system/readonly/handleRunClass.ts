import { AdtExecutor } from '@babamba2/mcp-abap-adt-clients';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import { return_error, return_response } from '../../../lib/utils';

/** Console output kept (a run that writes a whole table stays readable). */
const OUTPUT_MAX = 2_000_000;

export const TOOL_DEFINITION = {
  name: 'RunClass',
  available_in: ['onprem', 'cloud'] as const,
  description:
    '[runtime] Run an ABAP class that implements IF_OO_ADT_CLASSRUN (ADT "Run as console application") and return what its main method wrote with out->write( ). Executes code: development systems only (blocked on QA / PRD by the tier guard).',
  inputSchema: {
    type: 'object',
    properties: {
      class_name: {
        type: 'string',
        description: 'Class implementing IF_OO_ADT_CLASSRUN.',
      },
    },
    required: ['class_name'],
  },
} as const;

interface RunClassArgs {
  class_name: string;
}

/**
 * Runs a console class (POST /sap/bc/adt/oo/classrun/<class>) and returns its console text.
 * Used by callers that build a temporary $TMP class to call something (an AMDP procedure) and print the
 * result; the class itself is created / activated / deleted with the usual write tools.
 */
export async function handleRunClass(
  context: HandlerContext,
  args: RunClassArgs,
) {
  const { connection, logger } = context;
  try {
    const className = String(args?.class_name ?? '')
      .trim()
      .toUpperCase();
    if (!/^(\/[A-Z0-9_]+\/)?[A-Z0-9_]{1,30}$/.test(className)) {
      throw new Error('Parameter "class_name" must be a class name');
    }
    const executor = new AdtExecutor(connection, logger);
    const response = await executor.getClassExecutor().run({ className });
    const raw =
      typeof response?.data === 'string'
        ? response.data
        : JSON.stringify(response?.data ?? '');
    const output = raw.length > OUTPUT_MAX ? raw.slice(0, OUTPUT_MAX) : raw;
    return return_response({
      data: JSON.stringify(
        {
          success: true,
          class_name: className,
          output,
          truncated: raw.length > OUTPUT_MAX,
        },
        null,
        2,
      ),
      status: response?.status,
      statusText: response?.statusText,
      headers: response?.headers,
      config: response?.config,
    });
  } catch (error: any) {
    logger?.error('Error running class:', error);
    return return_error(error);
  }
}
