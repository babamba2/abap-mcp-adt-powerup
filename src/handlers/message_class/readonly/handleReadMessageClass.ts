/**
 * ReadMessageClass — the messages of a message class (SE91) through ADT
 * (GET /sap/bc/adt/messageclass/<name>). Read-only.
 */

import type { HandlerContext } from '../../../lib/handlers/interfaces';
import {
  type AxiosResponse,
  encodeSapObjectName,
  extractAdtErrorMessage,
  makeAdtRequestWithTimeout,
  return_error,
  return_response,
} from '../../../lib/utils';
import {
  MESSAGE_CLASS_CONTENT_TYPE,
  parseMessageClass,
} from '../messageClassXml';

export const TOOL_DEFINITION = {
  name: 'ReadMessageClass',
  available_in: ['onprem'] as const,
  description:
    '[read-only] Read a message class (SE91): package, master language and every message (number, text, self-explanatory flag, long text present). Use before UpdateMessageClass.',
  inputSchema: {
    type: 'object',
    properties: {
      message_class_name: {
        type: 'string',
        description: 'Message class name, e.g. ZMM_MSG',
      },
    },
    required: ['message_class_name'],
  },
} as const;

/** ADT URI of a message class. */
export function messageClassUri(name: string): string {
  return `/sap/bc/adt/messageclass/${encodeSapObjectName(name.toUpperCase()).toLowerCase()}`;
}

export async function handleReadMessageClass(
  context: HandlerContext,
  params: any,
) {
  const { connection, logger } = context;
  const name = String(params?.message_class_name ?? '')
    .trim()
    .toUpperCase();
  if (!name) return return_error(new Error('message_class_name is required'));
  try {
    const resp = await makeAdtRequestWithTimeout(
      connection,
      messageClassUri(name),
      'GET',
      'default',
      undefined,
      undefined,
      {
        Accept: MESSAGE_CLASS_CONTENT_TYPE,
      },
    );
    const xml =
      typeof resp.data === 'string' ? resp.data : String(resp.data ?? '');
    const info = parseMessageClass(xml);
    return return_response({
      data: JSON.stringify(
        {
          message_class: info.name || name,
          package: info.packageName,
          master_language: info.masterLanguage,
          description: info.description,
          messages: info.messages,
          count: info.messages.length,
        },
        null,
        2,
      ),
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {} as any,
    } as AxiosResponse);
  } catch (error: any) {
    const status = error?.response?.status;
    logger?.error(`ReadMessageClass ${name} failed: ${error?.message}`);
    return return_error(
      new Error(
        status === 404
          ? `Message class ${name} not found (or this system has no ADT message class resource — S/4HANA / BASIS 7.5x+ only).`
          : `Failed to read message class ${name}${status ? ` [${status}]` : ''}: ${extractAdtErrorMessage(error)}`,
      ),
    );
  }
}
