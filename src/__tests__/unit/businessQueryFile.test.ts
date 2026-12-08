/**
 * Unit tests for RunBusinessQuery output:"file" (lib/bizQueryFile + handler wiring).
 * callBizExecute is mocked; nothing touches SAP. Values are synthetic.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

jest.mock('../../lib/bizRfc', () => ({ callBizExecute: jest.fn() }));
jest.mock('../../lib/profile', () => ({
  getActiveAlias: () => 'demo-dev',
  getActiveTier: () => 'DEV',
}));

import { handleRunBusinessQuery } from '../../handlers/business/handleBusinessActions';
import {
  arrayCounts,
  BIZ_FILE_PATTERN,
  buildBizEnvelope,
  connectionHost,
  summarizeBizEnvelope,
  validateRunTag,
  writeBizEnvelope,
} from '../../lib/bizQueryFile';
import { callBizExecute } from '../../lib/bizRfc';

const mockCall = callBizExecute as jest.Mock;
let root: string;
const OLD_ENV = { ...process.env };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bizq-'));
  process.env.MCP_OUTPUT_DIR = root;
  process.env.SAP_URL = 'https://user:secret@sap.example.test:44300/path';
  process.env.SAP_CLIENT = '100';
  mockCall.mockReset();
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  process.env = { ...OLD_ENV };
});

const typedAnswer = {
  subrc: 0,
  message: 'OK',
  result: {
    action: 'MM.PO.LIST_OPEN',
    mode: 'QUERY',
    summary: '2 open schedule lines',
    open_items: [
      { ebeln: 'E1', ebelp: 10, etenr: 1, matnr: 'MAT-A', lifnr: 'V1' },
      { ebeln: 'E1', ebelp: 20, etenr: 1, lifnr: 'V1' },
    ],
    truncated: true,
    hidden_no_auth: 2,
    messages: [{ type: 'I', message: 'x' }],
  },
};
const kvAnswer = {
  subrc: 0,
  message: 'OK',
  result: {
    rows: [
      { row: 1, name: 'WERKS', value: 'P100' },
      { row: 1, name: 'LGORT', value: 'L1' },
      { row: 2, name: 'WERKS', value: 'P100' },
      { row: 2, name: 'LABST', value: '5.000' },
    ],
  },
};
const parse = (res: any) => JSON.parse(res.content[0].text);

describe('pure helpers', () => {
  it('takes only the host from SAP_URL (no credentials, no path)', () => {
    expect(connectionHost('https://user:secret@sap.example.test:44300/p')).toBe(
      'sap.example.test:44300',
    );
    expect(connectionHost('not a url')).toBeNull();
    expect(connectionHost(undefined)).toBeNull();
  });

  it.each(['', undefined, null])('accepts an empty runTag %p as none', (v) => {
    expect(validateRunTag(v)).toBeNull();
  });
  it.each(['a b', 'x/y', '../x', 'a'.repeat(33), 'ä', 'run\n1'])(
    'refuses runTag %p',
    (v) => {
      expect(() => validateRunTag(v)).toThrow(/runTag/);
    },
  );
  it('accepts a valid runTag', () => {
    expect(validateRunTag('imp-01_A')).toBe('imp-01_A');
  });

  it('counts typed arrays by length and kv rows by distinct row', () => {
    expect(arrayCounts(typedAnswer.result)).toEqual({
      open_items: 2,
      messages: 1,
    });
    expect(arrayCounts(kvAnswer.result)).toEqual({ rows: 2 });
    expect(arrayCounts(undefined)).toEqual({});
    expect(arrayCounts('x')).toEqual({});
  });
});

describe('handleRunBusinessQuery', () => {
  it('inline stays unchanged: the body carries the rows and writes no file', async () => {
    mockCall.mockResolvedValue(typedAnswer);
    const out = parse(
      await handleRunBusinessQuery({ connection: {} } as any, {
        action: 'MM.PO.LIST_OPEN',
        params: {},
      }),
    );
    expect(out.result.open_items).toHaveLength(2);
    expect(fs.existsSync(path.join(root, 'biz'))).toBe(false);
  });

  it('file mode writes one envelope and answers with counts only, never rows', async () => {
    mockCall.mockResolvedValue(typedAnswer);
    const res = await handleRunBusinessQuery({ connection: {} } as any, {
      action: 'MM.PO.LIST_OPEN',
      params: { date_basis: 'all_open', max_rows: 3 },
      output: 'file',
      runTag: 'imp01',
    });
    const text = res.content[0].text as string;
    const a = parse(res);
    expect(a).toMatchObject({
      ok: true,
      mode: 'QUERY',
      subrc: 0,
      failed: false,
      arrayCounts: { open_items: 2, messages: 1 },
      messageCount: 1,
      truncated: true,
      hidden_no_auth: 2,
    });
    expect(text).not.toContain('MAT-A');
    expect(text).not.toContain('open_items":[');
    expect(BIZ_FILE_PATTERN.test(path.basename(a.file))).toBe(true);
    expect(path.dirname(a.file)).toBe(path.join(root, 'biz'));

    const env = JSON.parse(fs.readFileSync(a.file, 'utf8'));
    expect(env.request).toEqual({
      action: 'MM.PO.LIST_OPEN',
      params: { date_basis: 'all_open', max_rows: 3 },
      precheck: false,
    });
    expect(env).toMatchObject({
      runTag: 'imp01',
      alias: 'demo-dev',
      system: 'sap.example.test:44300',
      client: '100',
      ok: true,
      mode: 'QUERY',
      subrc: 0,
    });
    expect(env.result.open_items[0].matnr).toBe('MAT-A');
    expect(JSON.stringify(env)).not.toContain('secret');
    expect(new Date(env.readAt).toISOString()).toBe(env.readAt);
  });

  it('an ok:false answer still writes a file and says failed', async () => {
    mockCall.mockResolvedValue({
      subrc: 4,
      message: 'Action failed: see messages',
      result: { failed: true, messages: [{ type: 'E', message: 'no BOM' }] },
    });
    const a = parse(
      await handleRunBusinessQuery({ connection: {} } as any, {
        action: 'PP.BOM.READ',
        params: { matnr: 'MAT-A', werks: 'P100' },
        output: 'file',
      }),
    );
    expect(a).toMatchObject({
      ok: false,
      subrc: 4,
      failed: true,
      messageCount: 1,
    });
    expect(JSON.parse(fs.readFileSync(a.file, 'utf8')).runTag).toBeNull();
  });

  it('kv answers are counted by distinct row', async () => {
    mockCall.mockResolvedValue(kvAnswer);
    const a = parse(
      await handleRunBusinessQuery({ connection: {} } as any, {
        action: 'MM.STOCK.GET',
        params: { matnr: 'MAT-A', werks: 'P100' },
        output: 'file',
      }),
    );
    expect(a.arrayCounts).toEqual({ rows: 2 });
    expect(a.truncated).toBe(false);
    expect(a.hidden_no_auth).toBe(0);
  });

  it('records precheck true in the request', async () => {
    mockCall.mockResolvedValue(kvAnswer);
    const a = parse(
      await handleRunBusinessQuery({ connection: {} } as any, {
        action: 'MM.PO.RELEASE',
        params: {},
        precheck: true,
        output: 'file',
      }),
    );
    expect(a.mode).toBe('PRECHECK');
    const env = JSON.parse(fs.readFileSync(a.file, 'utf8'));
    expect(env.request.precheck).toBe(true);
    expect(env.mode).toBe('PRECHECK');
  });

  it('a transport failure writes no file', async () => {
    mockCall.mockRejectedValue(new Error('connection refused'));
    const res: any = await handleRunBusinessQuery({ connection: {} } as any, {
      action: 'MM.STOCK.GET',
      params: {},
      output: 'file',
    });
    expect(res.isError).toBe(true);
    expect(fs.existsSync(path.join(root, 'biz'))).toBe(false);
  });

  it.each([
    [{ output: 'xml' }, /output must be/],
    [{ output: 'inline', runTag: 'a' }, /only valid with output "file"/],
    [{ output: 'file', runTag: 'bad tag' }, /runTag must match/],
    [{ output: 'file', runTag: '../x' }, /runTag must match/],
  ])('refuses %j', async (extra, re) => {
    const res: any = await handleRunBusinessQuery({ connection: {} } as any, {
      action: 'MM.STOCK.GET',
      params: {},
      ...extra,
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(re);
    expect(mockCall).not.toHaveBeenCalled();
  });

  it('file mode needs an action', async () => {
    const res: any = await handleRunBusinessQuery({ connection: {} } as any, {
      output: 'file',
    });
    expect(res.isError).toBe(true);
    expect(mockCall).not.toHaveBeenCalled();
  });
});

describe('writeBizEnvelope', () => {
  const env = () =>
    buildBizEnvelope({
      action: 'MM.STOCK.GET',
      params: {},
      precheck: false,
      runTag: null,
      alias: undefined,
      sapUrl: undefined,
      sapClient: undefined,
      now: new Date('2026-12-03T10:00:00.123Z'),
      mode: 'QUERY',
      result: kvAnswer as any,
    });

  it('never overwrites: two writes in the same millisecond make two files', () => {
    const now = new Date('2026-12-03T10:00:00.123Z');
    const a = writeBizEnvelope(env(), now);
    const b = writeBizEnvelope(env(), now);
    expect(a).not.toBe(b);
    expect(path.basename(a).startsWith('biz-20261203100000123-')).toBe(true);
    expect(fs.readdirSync(path.join(root, 'biz'))).toHaveLength(2);
  });

  it('null alias / system / client when the connection gives none', () => {
    expect(env()).toMatchObject({ alias: null, system: null, client: null });
  });

  it('refuses a write outside the output root (symlink out of the root)', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bizq-out-'));
    try {
      fs.symlinkSync(outside, path.join(root, 'biz'), 'junction');
    } catch {
      fs.rmSync(outside, { recursive: true, force: true });
      return; // symlinks not permitted on this machine
    }
    try {
      expect(() => writeBizEnvelope(env())).toThrow(/outside the MCP output/);
      expect(fs.readdirSync(outside)).toHaveLength(0);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('summary of an envelope without a result object is safe', () => {
    const e = { ...env(), result: undefined };
    expect(summarizeBizEnvelope(e as any, 'f')).toMatchObject({
      failed: false,
      arrayCounts: {},
      messageCount: 0,
      truncated: false,
      hidden_no_auth: 0,
    });
  });
});
