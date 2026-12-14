/**
 * ECC (BASIS < 7.50) lookups that reuse the DDIC read bridge where ADT has no
 * endpoint: SE11 views (DD02L class VIEW) and GetTypeInfo.
 */

import type { IAbapConnection } from '@babamba2/mcp-abap-adt-interfaces';
import {
  callDdicDomaRead,
  callDdicDtelRead,
  callDdicTablRead,
} from './rfcBackend';

export function isEccSystem(): boolean {
  return process.env.SAP_VERSION?.toUpperCase() === 'ECC';
}

/** An FM installed before MERGE / ALTER_FIELDS rejects the action. */
export function oldFunctionModuleHint(error: unknown): string {
  return /Unknown action/i.test(String((error as any)?.message ?? error))
    ? ' The ZMCP_ADT_DDIC_* function module on this system is older: reinstall it (/sc4sap:setup). Nothing was changed.'
    : '';
}

/** A bridge that cannot answer leaves the ADT lookups as before. */
async function ask(
  read: typeof callDdicTablRead,
  connection: IAbapConnection,
  params: { name: string; version: 'A' | 'I' },
) {
  try {
    return await read(connection, params);
  } catch {
    return null;
  }
}

/** The SE11 view definition, or null when the name is not a DDIC view. */
export async function readEccDdicView(
  connection: IAbapConnection,
  name: string,
  version: 'active' | 'inactive',
): Promise<any | null> {
  const answer = await ask(callDdicTablRead, connection, {
    name: name.toUpperCase(),
    version: version === 'inactive' ? 'I' : 'A',
  });
  if (answer?.subrc !== 0 || answer.result?.tabclass !== 'VIEW') return null;
  return answer.result;
}

/** Domain, data element, then table / structure. Null when none has the name. */
export async function readEccTypeInfo(
  connection: IAbapConnection,
  name: string,
): Promise<any | null> {
  const lookups = [
    ['domain', callDdicDomaRead],
    ['data_element', callDdicDtelRead],
    ['structure', callDdicTablRead],
  ] as const;
  for (const [objectType, read] of lookups) {
    const answer = await ask(read, connection, {
      name: name.toUpperCase(),
      version: 'A',
    });
    if (answer?.subrc === 0) {
      return { objectType, ...answer.result };
    }
  }
  return null;
}
