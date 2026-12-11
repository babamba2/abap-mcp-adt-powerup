/**
 * UpdateScreen Handler (Low-level) - Update ABAP Screen flow logic via RFC
 *
 * Uses ZMCP_ADT_DISPATCH RFC via SOAP. Deletes + re-inserts screen
 * since RPY_DYNPRO_INSERT is the standard update mechanism.
 */

import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  assertNoCheckErrors,
  runSyntaxCheck,
} from '../../../lib/preCheckBeforeActivation';
import { callDispatch } from '../../../lib/rfcBackend';
import { odataLowLevelRefusal } from '../../../lib/sourceWrite';
import {
  type AxiosResponse,
  isCloudConnection,
  restoreSessionInConnection,
  return_error,
  return_response,
} from '../../../lib/utils';

export const TOOL_DEFINITION = {
  name: 'UpdateScreenLow',
  available_in: ['onprem', 'legacy'] as const,
  description:
    '[low-level] Update an ABAP Screen (Dynpro) definition. Provide full screen data as JSON.',
  inputSchema: {
    type: 'object',
    properties: {
      program_name: { type: 'string', description: 'Parent program name.' },
      screen_number: {
        type: 'string',
        description: 'Screen number (e.g., 0100).',
      },
      dynpro_data: {
        type: 'string',
        description:
          'Complete screen definition as JSON (header, containers, fields_to_containers, flow_logic).',
      },
      lock_handle: {
        type: 'string',
        description: 'Lock handle from LockScreenLow.',
      },
      skip_check: {
        type: 'boolean',
        description:
          'Skip post-write syntax check. Default: false. When false, runs a program-tree syntax check on the parent program after DYNPRO_INSERT and surfaces any flow-logic errors with line numbers.',
      },
      transport_request: {
        type: 'string',
        description:
          'Transport request for the screen (LIMU DYNP). Passed to the dispatcher; it is used only by a ZMCP_ADT_DISPATCH that records screens on a transport.',
      },
      session_id: {
        type: 'string',
        description: 'Session ID from GetSession.',
      },
      session_state: {
        type: 'object',
        description: 'Session state from GetSession.',
        properties: {
          cookies: { type: 'string' },
          csrf_token: { type: 'string' },
          cookie_store: { type: 'object' },
        },
      },
    },
    required: ['program_name', 'screen_number', 'dynpro_data', 'lock_handle'],
  },
} as const;

interface UpdateScreenArgs {
  transport_request?: string;
  program_name: string;
  screen_number: string;
  dynpro_data: string;
  lock_handle: string;
  skip_check?: boolean;
  session_id?: string;
  session_state?: {
    cookies?: string;
    csrf_token?: string;
    cookie_store?: Record<string, string>;
  };
}

export async function handleUpdateScreen(
  context: HandlerContext,
  args: UpdateScreenArgs,
) {
  const { connection, logger } = context;
  try {
    const {
      program_name,
      transport_request,
      screen_number,
      dynpro_data,
      lock_handle,
      skip_check,
      session_id,
      session_state,
    } = args;
    if (!program_name || !screen_number || !dynpro_data || !lock_handle) {
      return return_error(
        new Error(
          'program_name, screen_number, dynpro_data, and lock_handle are required',
        ),
      );
    }
    if (isCloudConnection()) {
      return return_error(
        new Error('Screens are not available on cloud systems (ABAP Cloud).'),
      );
    }
    const refused = odataLowLevelRefusal('UpdateScreenLow', 'UpdateScreen');
    if (refused) return return_error(refused);
    if (session_id && session_state) {
      await restoreSessionInConnection(connection, session_id, session_state);
    }

    const programName = program_name.toUpperCase();
    logger?.info(`Updating screen: ${programName} / ${screen_number}`);

    // RPY_DYNPRO_INSERT runs with SUPPRESS_EXIST_CHECKS = 'X' and overwrites
    // the screen in place. No delete first: a delete that succeeds followed
    // by a failed insert would lose the screen.
    await callDispatch(connection, 'DYNPRO_INSERT', {
      program: programName,
      dynpro: screen_number,
      transport: transport_request ?? '',
      dynpro_data: dynpro_data,
    });

    // Post-write syntax check on the parent program tree (unless skipped).
    if (skip_check !== true) {
      const checkResult = await runSyntaxCheck(
        { connection, logger },
        { kind: 'screen', name: programName, parentProgramName: programName },
      );
      assertNoCheckErrors(
        checkResult,
        'Screen',
        `${programName}/${screen_number}`,
      );
    }

    logger?.info(`✅ Screen updated: ${programName}/${screen_number}`);

    return return_response({
      data: JSON.stringify(
        {
          success: true,
          program_name: programName,
          screen_number,
          session_id: session_id || null,
          message: `Screen ${programName}/${screen_number} updated successfully. Remember to unlock and activate.`,
        },
        null,
        2,
      ),
    } as AxiosResponse);
  } catch (error: any) {
    if (error?.isPreCheckFailure) {
      logger?.error(`Error updating screen: ${error.message}`);
      return return_error(error);
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger?.error(`Error updating screen: ${errorMessage}`);
    return return_error(new Error(`Failed to update screen: ${errorMessage}`));
  }
}
