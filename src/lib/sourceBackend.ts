/**
 * Source reads and search through the dispatcher (action 'SOURCE' →
 * ZMCP_ADT_SOURCE), used when SAP_SOURCE_BACKEND=odata.
 */

import type { IAbapConnection } from '@babamba2/mcp-abap-adt-interfaces';
import { callDispatch } from './rfcBackend';

export type SourceType =
  | 'PROG'
  | 'INCL'
  | 'FUNC'
  | 'CLAS'
  | 'INTF'
  | 'DDLS'
  | 'DDLX'
  | 'SRVD'
  /** local classes of a global class (behavior implementation) */
  | 'CCIMP';

export interface SourceResult {
  name: string;
  type: string;
  version: string;
  function_group?: string;
  source: string;
}

export interface SourceHit {
  name: string;
  type: string;
  description?: string;
  packageName?: string;
}

/** Dispatcher type → ADT type, as the ADT search answers it. */
const ADT_TYPES: Record<string, string> = {
  PROG: 'PROG/P',
  INCL: 'PROG/I',
  FUNC: 'FUGR/FF',
  FUGR: 'FUGR/F',
  DDLS: 'DDLS/DF',
  DDLX: 'DDLX/EX',
  BDEF: 'BDEF/BDO',
  SRVD: 'SRVD/SRV',
  SRVB: 'SRVB/SVB',
};

const SEARCH_TYPES: Record<string, string> = {
  '': '',
  PROG: 'PROG',
  'PROG/P': 'PROG',
  INCL: 'INCL',
  'PROG/I': 'INCL',
  FUNC: 'FUNC',
  'FUGR/FF': 'FUNC',
  FUGR: 'FUGR',
  'FUGR/F': 'FUGR',
  DDLS: 'DDLS',
  'DDLS/DF': 'DDLS',
  DDLX: 'DDLX',
  'DDLX/EX': 'DDLX',
  BDEF: 'BDEF',
  'BDEF/BDO': 'BDEF',
  SRVD: 'SRVD',
  'SRVD/SRV': 'SRVD',
  SRVB: 'SRVB',
  'SRVB/SVB': 'SRVB',
};

/** EV_SUBRC 4 = the object (or requested version) does not exist. */
export function isSourceNotFound(error: unknown): boolean {
  return /action=SOURCE, subrc=4\)/.test(String((error as Error)?.message));
}

export async function readSource(
  connection: IAbapConnection,
  type: SourceType,
  name: string,
  version: 'active' | 'inactive' = 'active',
): Promise<SourceResult> {
  const { result } = await callDispatch(connection, 'SOURCE', {
    action: 'READ',
    type,
    name: name.toUpperCase(),
    version: version === 'inactive' ? 'I' : 'A',
  });
  // never hand out an unreadable answer as an empty source
  if (typeof result?.source !== 'string') {
    throw new Error(`SOURCE READ ${name}: answer without a source field`);
  }
  // ADT delivers CRLF line ends
  return {
    ...(result as SourceResult),
    source: result.source.replace(/\r?\n/g, '\r\n'),
  };
}

/** All nested includes of a program or function group, main program not listed. */
export async function listIncludes(
  connection: IAbapConnection,
  type: 'PROG' | 'FUGR',
  name: string,
): Promise<string[]> {
  const { result } = await callDispatch(connection, 'SOURCE', {
    action: 'INCLUDES',
    type,
    name: name.toUpperCase(),
  });
  if (!Array.isArray(result?.includes)) {
    throw new Error(`SOURCE INCLUDES ${name}: answer without an includes list`);
  }
  return result.includes.map(String);
}

export async function readFunctionGroup(
  connection: IAbapConnection,
  name: string,
): Promise<{ name: string; description?: string; package?: string }> {
  const { result } = await callDispatch(connection, 'SOURCE', {
    action: 'GROUP',
    name: name.toUpperCase(),
  });
  if (!result?.name) {
    throw new Error(`SOURCE GROUP ${name}: answer without a name`);
  }
  return result;
}

/** Main program of a function group: SAPL<group>, /NS/SAPL<group> in a namespace. */
export function functionGroupProgram(group: string): string {
  return group.toUpperCase().replace(/^(\/[^/]+\/)?/, '$1SAPL');
}

/** One read-only SOURCE action whose answer must carry the given lists. */
async function querySource(
  connection: IAbapConnection,
  params: Record<string, unknown> & { action: string },
  lists: string[],
): Promise<any> {
  const { result } = await callDispatch(connection, 'SOURCE', params);
  // an unreadable answer is never an empty result
  if (lists.some((key) => !Array.isArray(result?.[key]))) {
    throw new Error(
      `SOURCE ${params.action}: answer without ${lists.join(' / ')} (is ZMCP_ADT_SOURCE up to date?)`,
    );
  }
  return result;
}

export async function listScreenNumbers(
  connection: IAbapConnection,
  program: string,
): Promise<{ screens: string[]; truncated: boolean }> {
  const result = await querySource(
    connection,
    { action: 'SCREENS', name: program.toUpperCase() },
    ['screens'],
  );
  return {
    screens: result.screens.map(String),
    truncated: result.truncated === true,
  };
}

/** Row keys as the database spells them. */
function upperKeys(rows: any[]): Record<string, string>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k.toUpperCase(), String(v ?? '')]),
    ),
  );
}

/** ZMCP_ADT_SOURCE takes at most this many t-codes per call. */
const TCODE_CHUNK = 200;

export async function readTransactionRows(
  connection: IAbapConnection,
  names: string[],
) {
  const tstc: Record<string, string>[] = [];
  const tstcp: Record<string, string>[] = [];
  for (let i = 0; i < names.length; i += TCODE_CHUNK) {
    const result = await querySource(
      connection,
      { action: 'TRANSACTION', names: names.slice(i, i + TCODE_CHUNK) },
      ['tstc', 'tstcp'],
    );
    tstc.push(...upperKeys(result.tstc));
    tstcp.push(...upperKeys(result.tstcp));
  }
  return { tstc, tstcp };
}

/**
 * One CTS answer served as the E070 / E07T / E071 reads of lib/legacyTransport,
 * so both paths build the same response.
 */
export async function readCtsTables(
  connection: IAbapConnection,
  params:
    | { action: 'TRANSPORT'; name: string }
    | { action: 'TRANSPORTS'; user: string; modifiable: boolean },
) {
  let result: any;
  try {
    result = await querySource(connection, params, ['headers', 'objects']);
  } catch (error) {
    if (params.action !== 'TRANSPORT' || !isSourceNotFound(error)) throw error;
    result = { headers: [], objects: [] };
  }
  const headers = upperKeys(result.headers);
  const tables: Record<string, Record<string, string>[]> = {
    E070: headers,
    E07T: headers.map((h) => ({ TRKORR: h.TRKORR, AS4TEXT: h.AS4TEXT })),
    E071: upperKeys(result.objects),
  };
  return {
    read: async (_c: IAbapConnection, table: string) => tables[table] ?? [],
    truncated: result.truncated === true,
  };
}

export async function searchSource(
  connection: IAbapConnection,
  pattern: string,
  objectType: string | undefined,
  max: number,
): Promise<{ results: SourceHit[]; truncated: boolean }> {
  const type = SEARCH_TYPES[(objectType ?? '').trim().toUpperCase()];
  if (type === undefined) {
    throw new Error(
      `SAP_SOURCE_BACKEND=odata searches PROG, INCL, FUNC, FUGR, DDLS, DDLX, BDEF, SRVD and SRVB only (got object_type '${objectType}').`,
    );
  }
  const { result } = await callDispatch(connection, 'SOURCE', {
    action: 'SEARCH',
    pattern: pattern.toUpperCase(),
    type,
    max,
  });
  if (!Array.isArray(result?.results)) {
    throw new Error('SOURCE SEARCH: answer without a results list');
  }
  return {
    results: result.results.map((r: any) => ({
      name: String(r.name),
      type: ADT_TYPES[r.type] ?? String(r.type),
      ...(r.description ? { description: String(r.description) } : {}),
      ...(r.package ? { packageName: String(r.package) } : {}),
    })),
    truncated: result.truncated === true,
  };
}

/** Tool answer of a Get* (data) or Read* (source_code) handler. */
export async function odataObjectAnswer(
  connection: IAbapConnection,
  type: SourceType,
  nameKey: string,
  name: string,
  version: 'active' | 'inactive',
  dataKey: string,
) {
  const read = await readSource(connection, type, name, version);
  const body: Record<string, unknown> = {
    success: true,
    [nameKey]: name.toUpperCase(),
    // the version actually delivered: active when there is no inactive one
    version: read.version === 'I' ? 'inactive' : 'active',
    [dataKey]: read.source,
  };
  if (dataKey === 'source_code') body.metadata = null;
  if (type === 'CCIMP') {
    // ADT delivers the global class source; the handler code sits in CCIMP
    const main = await readSource(connection, 'CLAS', name);
    body[dataKey] = main.source;
    body.local_implementations = read.source;
  }
  return {
    isError: false,
    content: [{ type: 'text' as const, text: JSON.stringify(body, null, 2) }],
  };
}
