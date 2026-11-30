/**
 * UpdateMessageClass — add, change or delete messages of an existing message class (SE91).
 *
 * Two routes:
 * - ADT (adds / changes): read the current XML, merge the changes, lock, PUT the whole document, unlock.
 *   Message classes have no inactive version: the change is live once the PUT succeeds. Only the master
 *   language is written.
 * - ZMCP_ADT_UTILS (deletes, and adds / changes when the ADT route fails): dispatcher action MSAG_UPDATE →
 *   FM ZMCP_MSAG_UPDATE writes T100 / T100U like SE91 and records each message as LIMU MESS on the request.
 *   ADT cannot delete messages on S/4HANA (measured 2026-11-27: a PUT keeps unlisted messages, DELETE …/
 *   messages/<nr> answers 423 under every lock), so deletes take this route only.
 * Both routes read the class back and report what SAP really holds.
 */

import { XMLParser } from 'fast-xml-parser';
import type { HandlerContext } from '../../../lib/handlers/interfaces';
import { callDispatch } from '../../../lib/rfcBackend';
import {
  type AxiosResponse,
  extractAdtErrorMessage,
  makeAdtRequestWithTimeout,
  return_error,
  return_response,
} from '../../../lib/utils';
import {
  isMsagUpdateMissing,
  MSAG_UPDATE_ACTION,
  MSAG_UPDATE_INSTALL_HINT,
  type MsagUpdateResult,
  msagUpdateParams,
} from '../messageClassRfc';
import {
  applyMessageChanges,
  MESSAGE_CLASS_CONTENT_TYPE,
  type MessageClassInfo,
  type MessageUpsert,
  normalizeMessageNumber,
  parseMessageClass,
  validateMessageChanges,
} from '../messageClassXml';
import { messageClassUri } from '../readonly/handleReadMessageClass';

const ACCEPT_LOCK =
  'application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result;q=0.8, application/vnd.sap.as+xml;charset=UTF-8;dataname=com.sap.adt.lock.result2;q=0.9';

export const TOOL_DEFINITION = {
  name: 'UpdateMessageClass',
  available_in: ['onprem'] as const,
  description:
    '[writes] Add, change or delete messages of an existing message class (SE91). Pass only the messages to add or change and the numbers to delete: others stay as they are. Texts are written in the master language, at most 73 characters, & / &1-&4 placeholders allowed. Adds / changes go through ADT; deletes (and adds / changes when ADT fails) go through ZMCP_ADT_UTILS (FM ZMCP_MSAG_UPDATE), which records each message on the transport request. A message with a long text is not deleted (SE91). Reads the class back to confirm; no activation needed. Read the class first with ReadMessageClass and check where a message is used before deleting it.',
  inputSchema: {
    type: 'object',
    properties: {
      message_class_name: {
        type: 'string',
        description: 'Message class name, e.g. ZMM_MSG',
      },
      messages: {
        type: 'array',
        description: 'Messages to add or change.',
        items: {
          type: 'object',
          properties: {
            number: { type: 'string', description: 'Message number 000-999' },
            text: {
              type: 'string',
              description: 'Short text (max 73 characters)',
            },
            self_explanatory: {
              type: 'boolean',
              description:
                'Self-explanatory flag (default: as before, true for a new message)',
            },
          },
          required: ['number', 'text'],
        },
      },
      delete_numbers: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Message numbers to delete (ZMCP_ADT_UTILS route; all languages of the message are removed).',
      },
      transport_request: {
        type: 'string',
        description:
          'Transport request number. Required for transportable packages.',
      },
    },
    required: ['message_class_name'],
  },
} as const;

interface UpdateMessageClassArgs {
  message_class_name: string;
  messages?: MessageUpsert[];
  delete_numbers?: string[];
  transport_request?: string;
}

/** What one route changed. */
interface RouteResult {
  added: string[];
  changed: string[];
  deleted: string[];
  route: 'adt' | 'zmcp_adt_utils';
  korrnum?: string | null;
  local?: boolean;
}

/** GET of the class XML through ADT. */
async function readClass(
  context: HandlerContext,
  uri: string,
): Promise<string> {
  const r = await makeAdtRequestWithTimeout(
    context.connection,
    uri,
    'GET',
    'default',
    undefined,
    undefined,
    { Accept: MESSAGE_CLASS_CONTENT_TYPE },
  );
  return typeof r.data === 'string' ? r.data : String(r.data ?? '');
}

/** The ADT route: merge, lock, PUT, unlock. Throws with the failed step in the message. */
async function writeViaAdt(
  context: HandlerContext,
  name: string,
  upserts: MessageUpsert[],
  transport?: string,
): Promise<RouteResult> {
  const { connection, logger } = context;
  const uri = messageClassUri(name);
  let lockHandle: string | undefined;
  let step = 'read';
  try {
    const merged = applyMessageChanges(
      await readClass(context, uri),
      upserts,
      [],
    );
    const corr = transport ? `&corrNr=${encodeURIComponent(transport)}` : '';
    connection.setSessionType('stateful');
    // A PUT adds and changes messages but keeps the ones it does not list (measured on S/4HANA 2026-11-27).
    if (merged.added.length || merged.changed.length) {
      step = 'lock';
      const lock = await makeAdtRequestWithTimeout(
        connection,
        `${uri}?_action=LOCK&accessMode=MODIFY`,
        'POST',
        'default',
        null,
        undefined,
        { Accept: ACCEPT_LOCK },
      );
      const parsed = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '',
      }).parse(lock.data || '');
      const handle =
        parsed?.['asx:abap']?.['asx:values']?.DATA?.LOCK_HANDLE ||
        lock.headers?.['x-sap-adt-lock-handle'];
      if (!handle)
        throw new Error(
          `Failed to obtain a lock handle for message class ${name}`,
        );
      lockHandle = String(handle);
      step = 'write';
      await makeAdtRequestWithTimeout(
        connection,
        `${uri}?lockHandle=${encodeURIComponent(lockHandle)}${corr}`,
        'PUT',
        'default',
        merged.xml,
        undefined,
        {
          'Content-Type': `${MESSAGE_CLASS_CONTENT_TYPE}; charset=utf-8`,
          Accept: MESSAGE_CLASS_CONTENT_TYPE,
        },
      );
      step = 'unlock';
      await makeAdtRequestWithTimeout(
        connection,
        `${uri}?_action=UNLOCK&lockHandle=${encodeURIComponent(lockHandle)}`,
        'POST',
        'default',
        null,
      );
      lockHandle = undefined;
    }
    connection.setSessionType('stateless');
    return {
      added: merged.added,
      changed: merged.changed,
      deleted: [],
      route: 'adt',
      korrnum: transport ?? null,
    };
  } catch (error: any) {
    if (lockHandle) {
      try {
        connection.setSessionType('stateful');
        await makeAdtRequestWithTimeout(
          connection,
          `${uri}?_action=UNLOCK&lockHandle=${encodeURIComponent(lockHandle)}`,
          'POST',
          'default',
          null,
        );
      } catch (unlockErr) {
        logger?.warn(
          `Failed to unlock message class ${name} after error: ${unlockErr instanceof Error ? unlockErr.message : String(unlockErr)}`,
        );
      }
    }
    connection.setSessionType('stateless');
    const status = error?.response?.status;
    throw new Error(
      `ADT step=${step}${status ? ` [${status}]` : ''}: ${extractAdtErrorMessage(error)}`,
    );
  }
}

/** The ZMCP_ADT_UTILS route: one all-or-nothing call of ZMCP_MSAG_UPDATE. */
async function writeViaUtils(
  context: HandlerContext,
  name: string,
  upserts: MessageUpsert[],
  deletes: string[],
  transport?: string,
): Promise<RouteResult> {
  let resp: { result: any; message: string };
  try {
    resp = await callDispatch(
      context.connection,
      MSAG_UPDATE_ACTION,
      msagUpdateParams(name, upserts, deletes, transport),
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (isMsagUpdateMissing(msg))
      throw new Error(`${MSAG_UPDATE_INSTALL_HINT} (SAP said: ${msg})`);
    throw error;
  }
  const r: MsagUpdateResult =
    resp?.result && typeof resp.result === 'object' ? resp.result : {};
  return {
    added: r.added ?? [],
    changed: r.changed ?? [],
    deleted: r.deleted ?? [],
    route: 'zmcp_adt_utils',
    korrnum: r.korrnum || null,
    local: r.local === true,
  };
}

export async function handleUpdateMessageClass(
  context: HandlerContext,
  params: any,
) {
  const { logger } = context;
  const args: UpdateMessageClassArgs = params ?? {};
  const name = String(args.message_class_name ?? '')
    .trim()
    .toUpperCase();
  const upserts = Array.isArray(args.messages) ? args.messages : [];
  const deletes = (
    Array.isArray(args.delete_numbers) ? args.delete_numbers : []
  ).map(String);
  if (!name) return return_error(new Error('message_class_name is required'));
  if (!upserts.length && !deletes.length)
    return return_error(
      new Error(
        'Nothing to do: pass messages to add or change, or delete_numbers',
      ),
    );
  const invalid = validateMessageChanges(upserts, deletes);
  if (invalid.length)
    return return_error(
      new Error(`Invalid changes for ${name}: ${invalid.join('; ')}`),
    );

  const uri = messageClassUri(name);
  let written: RouteResult;
  let adtError: string | undefined;
  try {
    if (deletes.length) {
      // ADT cannot delete: the whole request goes through ZMCP_ADT_UTILS in one all-or-nothing call
      written = await writeViaUtils(
        context,
        name,
        upserts,
        deletes,
        args.transport_request,
      );
    } else {
      try {
        written = await writeViaAdt(
          context,
          name,
          upserts,
          args.transport_request,
        );
      } catch (error) {
        adtError = error instanceof Error ? error.message : String(error);
        logger?.warn(
          `UpdateMessageClass ${name}: ADT route failed (${adtError}); trying ZMCP_ADT_UTILS`,
        );
        try {
          written = await writeViaUtils(
            context,
            name,
            upserts,
            [],
            args.transport_request,
          );
        } catch (utilsError) {
          const u =
            utilsError instanceof Error
              ? utilsError.message
              : String(utilsError);
          throw new Error(`${adtError}; ZMCP_ADT_UTILS route: ${u}`);
        }
      }
    }
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    logger?.error(`UpdateMessageClass ${name} failed: ${msg}`);
    return return_error(
      new Error(`Failed to update message class ${name}: ${msg}`),
    );
  }

  // read back: report what SAP really holds, never a success it does not show
  let after: MessageClassInfo | undefined;
  try {
    after = parseMessageClass(await readClass(context, uri));
  } catch (error) {
    if (written.route === 'adt')
      return return_error(
        new Error(
          `Message class ${name} was written but could not be read back: ${extractAdtErrorMessage(error)}`,
        ),
      );
    // no ADT read on this system: ZMCP_MSAG_UPDATE committed and answered with what it wrote
  }
  if (after) {
    // SAP keeps texts without trailing blanks (CHAR 73): compare without them
    const now = new Map(
      after.messages.map((m) => [m.number, m.text.trimEnd()]),
    );
    const wrong = [
      ...upserts
        .map((u) => ({
          nr: normalizeMessageNumber(u.number) ?? '',
          text: u.text,
        }))
        .filter((u) => now.get(u.nr) !== u.text.trimEnd())
        .map((u) => `${u.nr} not written`),
      ...deletes
        .map((d) => normalizeMessageNumber(d) ?? '')
        .filter((nr) => now.has(nr))
        .map((nr) => `${nr} still there`),
    ];
    if (wrong.length)
      return return_error(
        new Error(
          `SAP accepted the request but message class ${name} does not show the change: ${wrong.join(', ')}`,
        ),
      );
  }

  const result = {
    success: true,
    message_class: name,
    type: 'MSAG/N',
    route: written.route,
    added: written.added,
    changed: written.changed,
    deleted: written.deleted,
    transport_request: written.korrnum ?? args.transport_request ?? null,
    local_package: written.local,
    verified: after
      ? 'read back through ADT'
      : 'reported by ZMCP_MSAG_UPDATE (no ADT read on this system)',
    adt_error: adtError,
    message: `Message class ${name}: ${written.added.length} added, ${written.changed.length} changed, ${written.deleted.length} deleted (${written.route === 'adt' ? 'ADT' : 'ZMCP_ADT_UTILS'})`,
  };
  logger?.info(result.message);
  return return_response({
    data: JSON.stringify(result, null, 2),
    status: 200,
    statusText: 'OK',
    headers: {},
    config: {} as any,
  } as AxiosResponse);
}
