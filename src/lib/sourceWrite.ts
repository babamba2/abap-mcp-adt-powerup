/**
 * Saving and activating source with SAP_SOURCE_BACKEND=odata (experimental),
 * through dispatcher action SOURCE → ZMCP_ADT_SOURCE action WRITE →
 * ZMCP_ADT_SOURCE_WRITE. Lock, safety checks and release happen inside each
 * SAP call; nothing is held between calls.
 */

import { createHash } from 'node:crypto';
import type { IAbapConnection } from '@babamba2/mcp-abap-adt-interfaces';
import { getSourceBackend } from './adtBlock';
import { callDispatch } from './rfcBackend';
import { readSource } from './sourceBackend';

export type WritableType = 'PROG' | 'INCL' | 'FUNC';

export interface WriteMessage {
  type: string;
  text: string;
  line?: number;
}

export interface WriteResult {
  saved: boolean;
  activated: boolean;
  recorded: boolean;
  local: boolean;
  checked: boolean;
  korrnum: string;
  hash: string;
  data: string;
  /** CDS READ only: version delivered, 'A' or 'I' */
  version?: string;
  /** CDS PUBLISH / UNPUBLISH only: state read after the action */
  published?: boolean;
  changed?: boolean;
  errors: WriteMessage[];
  warnings: WriteMessage[];
  objects: Array<{ type: string; name: string }>;
}

/** Failed write; `result` says what SAP had already done. */
export class SourceWriteError extends Error {
  constructor(
    message: string,
    readonly result: WriteResult,
  ) {
    super(message);
    this.name = 'SourceWriteError';
  }
}

/** SHA-256 of the source normalised as ZMCP_ADT_SOURCE_WRITE does. */
export function hashSource(source: string): string {
  const lines = source.split('\n').map((l) => l.replace(/[ \t\r]+$/, ''));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex');
}

function normalise(raw: any): WriteResult {
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    saved: raw?.saved === true,
    activated: raw?.activated === true,
    recorded: raw?.recorded === true,
    local: raw?.local === true,
    checked: raw?.checked === true,
    korrnum: String(raw?.korrnum ?? ''),
    hash: String(raw?.hash ?? ''),
    data: String(raw?.data ?? ''),
    version: String(raw?.version ?? ''),
    published: typeof raw?.published === 'boolean' ? raw.published : undefined,
    changed: raw?.changed === true,
    errors: list(raw?.errors),
    warnings: list(raw?.warnings),
    objects: list(raw?.objects),
  };
}

export async function callWrite(
  connection: IAbapConnection,
  op: string,
  params: Record<string, unknown>,
  /** ZMCP_ADT_SOURCE action: CDS / RAP writes have their own */
  action: 'WRITE' | 'WRITE_CDS' = 'WRITE',
): Promise<{ message: string; result: WriteResult }> {
  const { result: outer } = await callDispatch(connection, 'SOURCE', {
    action,
    op,
    ...params,
  });
  // the inner return code travels in the result; no answer is never success
  if (typeof outer?.subrc !== 'number' || typeof outer?.result !== 'string') {
    throw new Error(
      `SOURCE WRITE ${op}: unreadable answer (is ZMCP_ADT_SOURCE up to date?). State of the object unknown, read it.`,
    );
  }
  let result: WriteResult;
  try {
    result = normalise(JSON.parse(outer.result));
  } catch {
    throw new Error(
      `SOURCE WRITE ${op}: unreadable result. State of the object unknown, read it.`,
    );
  }
  const message = String(outer.message ?? '');
  if (outer.subrc !== 0) {
    const detail = result.errors
      .map((e) => `${e.line ? `[L${e.line}] ` : ''}${e.text}`)
      .join(' | ');
    throw new SourceWriteError(
      `ZMCP_ADT_SOURCE_WRITE ${op} (subrc=${outer.subrc}): ${message}${detail ? ` — ${detail}` : ''}`,
      result,
    );
  }
  return { message, result };
}

/** Newest saved version (inactive when there is one), as SAP would overwrite it. */
export async function readNewest(
  connection: IAbapConnection,
  type: WritableType,
  name: string,
) {
  return readSource(connection, type, name, 'inactive');
}

export async function activateViaOData(
  connection: IAbapConnection,
  objects: Array<{ type: WritableType; name: string }>,
): Promise<{ message: string; result: WriteResult }> {
  return callWrite(connection, 'ACTIVATE', {
    objects: objects.map((o) => ({
      type: o.type,
      name: o.name.toUpperCase(),
    })),
  });
}

export async function checkProgramViaOData(
  connection: IAbapConnection,
  name: string,
  source?: string,
): Promise<WriteResult> {
  const { result } = await callWrite(connection, 'CHECK', {
    type: 'PROG',
    name: name.toUpperCase(),
    ...(source !== undefined ? { source: source.replace(/\r\n/g, '\n') } : {}),
  });
  return result;
}

export async function listInactiveViaOData(
  connection: IAbapConnection,
): Promise<Array<{ name: string; type: string }>> {
  const { result } = await callWrite(connection, 'INACTIVE', {});
  // ZMCP_ADT_SOURCE_WRITE already answers ADT types (PROG/P, PROG/I, FUGR/FF)
  return result.objects.map((o) => ({
    name: String(o.name),
    type: String(o.type),
  }));
}

export interface SaveArgs {
  type: WritableType;
  name: string;
  source: string;
  transport?: string;
  activate?: boolean;
  /** Hash of the source the new text was derived from; else read now. */
  baseHash?: string;
  /** FUNC only: the group the caller named. */
  functionGroup?: string;
}

/** Save (and optionally activate) one program, include or function module. */
export async function saveViaOData(
  connection: IAbapConnection,
  args: SaveArgs,
): Promise<Record<string, unknown>> {
  const name = args.name.toUpperCase();
  let baseHash = args.baseHash;
  if (!baseHash || args.functionGroup) {
    const current = await readNewest(connection, args.type, name);
    if (
      args.functionGroup &&
      current.function_group?.toUpperCase() !== args.functionGroup.toUpperCase()
    ) {
      throw new Error(
        `Function module ${name} belongs to group ${current.function_group}, not ${args.functionGroup}. Nothing changed.`,
      );
    }
    baseHash ??= hashSource(current.source);
  }
  const saved = await callWrite(connection, 'SAVE', {
    type: args.type,
    name,
    source: args.source.replace(/\r\n/g, '\n'),
    base_hash: baseHash,
    transport: args.transport ?? '',
  });
  const out: Record<string, unknown> = {
    success: true,
    activated: false,
    transport_request: saved.result.korrnum || undefined,
    local: saved.result.local || undefined,
    syntax_checked_before_save: saved.result.checked,
    check_warnings: saved.result.warnings.length
      ? saved.result.warnings
      : undefined,
    message: `${name} saved as inactive version (not activated)`,
    source_size_bytes: args.source.length,
  };
  if (args.activate) {
    try {
      await activateViaOData(connection, [{ type: args.type, name }]);
    } catch (error: any) {
      throw new Error(
        `${name}: the new source IS saved as inactive version${saved.result.korrnum ? ` on ${saved.result.korrnum}` : ''}, but activation failed; the active version is unchanged. ${error?.message || error}`,
      );
    }
    out.activated = true;
    out.message = `${name} saved and activated`;
  }
  return out;
}

export type SnapshotKind = 'CUA' | 'DYNPRO' | 'TEXT';

/** Hash of what a guarded write is going to overwrite. Take it BEFORE reading. */
export async function snapshotViaOData(
  connection: IAbapConnection,
  program: string,
  kind: SnapshotKind,
  extra: { dynpro?: string; language?: string } = {},
): Promise<string> {
  const { result } = await callWrite(connection, 'SNAPSHOT', {
    name: program.toUpperCase(),
    kind,
    ...extra,
  });
  if (!result.hash) throw new Error('SOURCE WRITE SNAPSHOT: no hash returned');
  return result.hash;
}

export type GuardedAction =
  | 'CUA_WRITE'
  | 'DYNPRO_INSERT'
  | 'DYNPRO_DELETE'
  | 'TEXTPOOL_WRITE';

/** One dispatcher / text pool write under the program lock. */
export async function guardedWriteViaOData(
  connection: IAbapConnection,
  inner: GuardedAction,
  program: string,
  params: Record<string, unknown>,
  base: string,
  extra: { transport?: string; dynpro?: string; language?: string } = {},
): Promise<WriteResult> {
  const name = program.toUpperCase();
  const { result } = await callWrite(connection, 'GUARDED', {
    name,
    inner,
    inner_params: JSON.stringify({
      ...params,
      program: name,
      transport: extra.transport ?? '',
    }),
    base_hash: base,
    transport: extra.transport ?? '',
    ...(extra.dynpro ? { dynpro: extra.dynpro } : {}),
    ...(extra.language ? { language: extra.language } : {}),
  });
  return result;
}

/** activate=true after a guarded write; the write itself already happened. */
export async function activateAfterWrite(
  connection: IAbapConnection,
  program: string,
): Promise<void> {
  try {
    await activateViaOData(connection, [{ type: 'PROG', name: program }]);
  } catch (error: any) {
    throw new Error(
      `The change IS written to ${program}, but activating the program failed: ${error?.message || error}`,
    );
  }
}

/** Low-level writes rely on an ADT lock_handle, which odata cannot take. */
export function odataLowLevelRefusal(
  tool: string,
  instead: string,
): Error | undefined {
  if (getSourceBackend() !== 'odata') return undefined;
  return new Error(
    `SAP_SOURCE_BACKEND=odata: ${tool} writes without a lock. Nothing was written. Use ${instead}, which locks inside SAP.`,
  );
}
