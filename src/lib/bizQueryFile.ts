/**
 * output: "file" for RunBusinessQuery.
 *
 * The rows of a business query are evidence for the impact graph of the assist
 * skill. They must not pass through the model, so with output="file" the answer
 * is written as one envelope file under <output root>/biz/ and the tool returns
 * only the file path and counts.
 *
 * Envelope: { request, runTag, alias, system, client, readAt, ok, mode, subrc, message, result }.
 * `system` and `client` come from the MCP connection (SAP returns neither).
 * The file name is chosen here (UTC stamp + random), created exclusively so a
 * retry or a second session never overwrites evidence.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { BizMode, BizResult } from './bizRfc';
import { safeOutputPath } from './sourceOutput';

export const BIZ_OUTPUT_SUBDIR = 'biz';
export const RUN_TAG_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** The only file name shape this module writes (ingest pins the same pattern). */
export const BIZ_FILE_PATTERN = /^biz-\d{17}-[a-f0-9]{8}\.json$/;

export interface BizEnvelope {
  request: {
    action: string;
    params: Record<string, unknown>;
    precheck: boolean;
  };
  runTag: string | null;
  alias: string | null;
  system: string | null;
  client: string | null;
  readAt: string;
  ok: boolean;
  mode: BizMode;
  subrc: number;
  message: string;
  result: unknown;
}

export interface BizFileAnswer {
  ok: boolean;
  mode: BizMode;
  subrc: number;
  message: string;
  failed: boolean;
  file: string;
  arrayCounts: Record<string, number>;
  messageCount: number;
  truncated: boolean;
  hidden_no_auth: number;
}

/** Host of SAP_URL without credentials or path; null when it cannot be read. */
export function connectionHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

export function validateRunTag(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v);
  if (!RUN_TAG_PATTERN.test(s)) {
    throw new Error(
      'runTag must match [A-Za-z0-9_-] and be 1-32 characters long',
    );
  }
  return s;
}

export function buildBizEnvelope(input: {
  action: string;
  params: Record<string, unknown>;
  precheck: boolean;
  runTag: string | null;
  alias: string | undefined;
  sapUrl: string | undefined;
  sapClient: string | undefined;
  now: Date;
  mode: BizMode;
  result: BizResult;
}): BizEnvelope {
  return {
    request: {
      action: input.action,
      params: input.params,
      precheck: input.precheck,
    },
    runTag: input.runTag,
    alias: input.alias ?? null,
    system: connectionHost(input.sapUrl),
    client: input.sapClient ? String(input.sapClient) : null,
    readAt: input.now.toISOString(),
    ok: input.result.subrc === 0,
    mode: input.mode,
    subrc: input.result.subrc,
    message: input.result.message,
    result: input.result.result,
  };
}

/**
 * Counts per array field of `result`: kv rows ({row, name, value}) are counted
 * as distinct `row` values, every other array by length. Generic on purpose:
 * this server does not read the action catalog.
 */
export function arrayCounts(result: unknown): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!result || typeof result !== 'object') return counts;
  for (const [key, value] of Object.entries(
    result as Record<string, unknown>,
  )) {
    if (!Array.isArray(value)) continue;
    const isKv =
      value.length > 0 &&
      value.every(
        (r) =>
          r &&
          typeof r === 'object' &&
          'row' in r &&
          'name' in r &&
          'value' in r,
      );
    counts[key] = isKv
      ? new Set(value.map((r: { row: unknown }) => String(r.row))).size
      : value.length;
  }
  return counts;
}

export function summarizeBizEnvelope(
  env: BizEnvelope,
  file: string,
): BizFileAnswer {
  const result =
    env.result && typeof env.result === 'object'
      ? (env.result as Record<string, unknown>)
      : {};
  const hidden = Number(result.hidden_no_auth);
  return {
    ok: env.ok,
    mode: env.mode,
    subrc: env.subrc,
    message: env.message,
    failed: result.failed === true,
    file,
    arrayCounts: arrayCounts(result),
    messageCount: Array.isArray(result.messages) ? result.messages.length : 0,
    truncated: result.truncated === true,
    hidden_no_auth: Number.isFinite(hidden) ? hidden : 0,
  };
}

function stamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:.TZ]/g, '')
    .slice(0, 17);
}

/** Write the envelope exclusively under <root>/biz/ and return the absolute path. */
export function writeBizEnvelope(env: BizEnvelope, now = new Date()): string {
  const body = JSON.stringify(env);
  for (let attempt = 0; attempt < 5; attempt++) {
    const name = `biz-${stamp(now)}-${crypto.randomBytes(4).toString('hex')}.json`;
    const target = safeOutputPath(path.join(BIZ_OUTPUT_SUBDIR, name));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.writeFileSync(target, body, {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
      return target;
    } catch (e: any) {
      if (e?.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('could not create a unique business-query file');
}
