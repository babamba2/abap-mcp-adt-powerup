/**
 * Where-used and ST22 dumps through ZMCP_ADT_SOURCE (→ ZMCP_ADT_SOURCE_DIAG),
 * used when SAP_SOURCE_BACKEND=odata. Header facts only: no ADT long text and
 * no variable contents.
 */

import type { IAbapConnection } from '@babamba2/mcp-abap-adt-interfaces';
import { mapDumpListResult, toSapDate } from './legacyDumps';
import { callDispatch } from './rfcBackend';
import { readSource } from './sourceBackend';

async function diag(
  connection: IAbapConnection,
  params: Record<string, unknown> & { action: string },
  list: string,
): Promise<any> {
  const { result } = await callDispatch(connection, 'SOURCE', params);
  // an unreadable answer is never an empty result
  if (!Array.isArray(result?.[list])) {
    throw new Error(
      `SOURCE ${params.action}: answer without ${list} (are ZMCP_ADT_SOURCE and ZMCP_ADT_SOURCE_DIAG up to date?)`,
    );
  }
  return result;
}

/** Same shape as utils.getWhereUsedList of the client library. */
export async function odataWhereUsed(
  connection: IAbapConnection,
  objectName: string,
  objectType: string,
  maxRows?: number,
) {
  const result = await diag(
    connection,
    {
      action: 'WHERE_USED',
      object_name: objectName,
      object_type: objectType,
      max_rows: maxRows && maxRows > 0 ? Math.floor(maxRows) : 0,
    },
    'references',
  );
  const rows: any[] = result.references;
  const truncated = result.truncated === true;
  return {
    objectName: objectName.toUpperCase(),
    objectType,
    totalReferences: rows.length,
    resultDescription: `${rows.length} referencing object(s) (cross-reference tables)`,
    references: rows.map((r) => ({
      name: String(r.name ?? ''),
      type: String(r.type ?? ''),
      uri: '',
      packageName: r.package_name ? String(r.package_name) : undefined,
      responsible: undefined as string | undefined,
      usageInformation: r.include
        ? `include ${r.include}`
        : String(r.usage ?? ''),
      objectIdentifier: undefined as string | undefined,
    })),
    notes: [
      'SAP_SOURCE_BACKEND=odata: searched in the cross-reference tables, not the ADT information system. No object_identifier (GetUsageSnippets needs ADT).',
      ...(truncated
        ? ['The search hit its row cap in SAP: the list is incomplete.']
        : []),
    ],
  };
}

export async function odataListDumps(
  connection: IAbapConnection,
  opts: { from?: unknown; to?: unknown; user?: string; maxRows?: number },
) {
  const date_from = toSapDate(opts.from);
  const date_to = toSapDate(opts.to);
  const result = await diag(
    connection,
    {
      action: 'DUMPS',
      date_from,
      date_to,
      user: opts.user ?? '',
      max_rows: opts.maxRows ?? 200,
    },
    'dumps',
  );
  const { dumps, truncated } = mapDumpListResult(result);
  return {
    source: 'ZMCP_ADT_SOURCE DUMPS (SNAP headers)',
    // without dates SAP lists the last 7 days
    date_from,
    date_to,
    count: dumps.length,
    truncated,
    dumps,
  };
}

/** Key fields of an ADT dump id (see buildDumpId in legacyDumps). */
export function parseDumpId(dumpId: string) {
  let id = String(dumpId ?? '');
  if (id.includes('%')) {
    try {
      id = decodeURIComponent(id);
    } catch {
      // not URL-encoded after all
    }
  }
  if (!/^\d{14}/.test(id) || id.length <= 61 || id.length > 71) {
    throw new Error(
      'SAP_SOURCE_BACKEND=odata: dump_id must be one returned by RuntimeListDumps.',
    );
  }
  const part = (from: number, to: number) => id.slice(from, to).trimEnd();
  return {
    datum: part(0, 8),
    uzeit: part(8, 14),
    ahost: part(14, 46),
    uname: part(46, 58),
    mandt: part(58, 61),
    modno: part(61, 71),
  };
}

const EXCERPT_RADIUS = 10;

/** Active source lines around the failing line; the line is marked with '>'. */
async function sourceExcerpt(
  connection: IAbapConnection,
  include: string,
  line: number,
): Promise<string | undefined> {
  if (!include || !(line > 0)) return undefined;
  for (const type of ['INCL', 'PROG'] as const) {
    try {
      const { source } = await readSource(connection, type, include);
      const lines = source.split('\r\n');
      const first = Math.max(0, line - 1 - EXCERPT_RADIUS);
      return lines
        .slice(first, line + EXCERPT_RADIUS)
        .map((text, i) => {
          const no = first + i + 1;
          return `${no === line ? '>' : ' '}${no} ${text}`;
        })
        .join('\r\n');
    } catch {
      // try the next object type; the excerpt is optional
    }
  }
  return undefined;
}

export async function odataGetDump(
  connection: IAbapConnection,
  dumpId: string,
) {
  const result = await diag(
    connection,
    { action: 'DUMPS', ...parseDumpId(dumpId) },
    'dumps',
  );
  const [dump] = mapDumpListResult(result).dumps;
  if (!dump) throw new Error(`Dump ${dumpId} not found`);
  const excerpt = await sourceExcerpt(
    connection,
    dump.include,
    Number(dump.line),
  );
  return {
    success: true,
    dump_id: dumpId,
    summary: {
      runtimeError: dump.runtime_error,
      program: dump.program,
      user: dump.user,
      date: dump.date,
      time: dump.time,
      host: dump.host,
      client: dump.client,
      termination: { object: dump.include, line: Number(dump.line) || 0 },
    },
    ...(excerpt ? { source_excerpt: excerpt } : {}),
    note: 'SAP_SOURCE_BACKEND=odata: dump header and current active source only. The ST22 long text, call stack and variables need ADT (or ST22).',
  };
}
