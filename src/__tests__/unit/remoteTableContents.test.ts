import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  conditionFields,
  dispatchErrorText,
  handleGetRemoteTableContents,
  readRemoteDestinations,
  rememberRemoteDestination,
  splitWhereLines,
} from '../../handlers/table/readonly/handleGetRemoteTableContents';
import { getActiveAlias } from '../../lib/profile';
import { callDispatch } from '../../lib/rfcBackend';

jest.mock('../../lib/rfcBackend', () => ({ callDispatch: jest.fn() }));
jest.mock('../../lib/profile', () => ({ getActiveAlias: jest.fn() }));
jest.mock('../../lib/policy/viewBases', () => ({
  viewBaseTables: async (_c: unknown, names: string[]) =>
    names.includes('ZV_USERS') ? ['USR02'] : [],
}));
jest.mock('../../lib/policy/tableBlocklist', () => ({
  activeProfile: () => 'standard',
  checkTables: (names: string[]) =>
    names.filter((n) => n === 'USR02').map((n) => ({ table: n })),
  evaluateHits: (hits: Array<{ table: string }>) =>
    hits.length
      ? { kind: 'deny', message: `blocked: ${hits[0].table}` }
      : { kind: 'allow' },
}));

const dispatch = callDispatch as jest.Mock;
const alias = getActiveAlias as jest.Mock;
const ctx = { connection: {} as any, logger: undefined } as any;
const textOf = (r: any) => r.content[0].text as string;

describe('splitWhereLines', () => {
  it('returns no lines for an empty condition', () => {
    expect(splitWhereLines(undefined)).toEqual([]);
    expect(splitWhereLines('   ')).toEqual([]);
  });

  it('keeps every line within 72 characters and the words in order', () => {
    const cond =
      "VBELN IN ('0000000001', '0000000002', '0000000003', '0000000004', '0000000005') AND VKORG = '1000' AND AUART = 'OR'";
    const lines = splitWhereLines(cond);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(72);
    expect(lines.join(' ')).toBe(cond);
  });

  it('never splits a quoted literal that contains spaces', () => {
    const literal = "'A LITERAL WITH SEVERAL SPACES INSIDE IT'";
    const lines = splitWhereLines(
      `${'X'.repeat(40)} = 'Y' AND NAME1 = ${literal}`,
    );
    expect(lines.some((l) => l.includes(literal))).toBe(true);
  });

  it("keeps an escaped quote ('') inside one literal", () => {
    expect(splitWhereLines("NAME1 = 'O''BRIEN AND CO'")).toEqual([
      "NAME1 = 'O''BRIEN AND CO'",
    ]);
  });

  it('splits a long IN list without blanks after its commas, never inside a literal', () => {
    const values = Array.from({ length: 30 }, (_, i) => `'00000${i},(${i})'`);
    const cond = `(VBELN IN(${values.join(',')}))AND(VKORG='1000')`;
    const lines = splitWhereLines(cond);
    for (const l of lines) {
      expect(l.length).toBeLessThanOrEqual(72);
      expect((l.match(/'/g) ?? []).length % 2).toBe(0);
    }
    for (const v of values) expect(lines.some((l) => l.includes(v))).toBe(true);
    expect(lines.join('').replace(/\s/g, '')).toBe(cond.replace(/\s/g, ''));
  });

  it('refuses an unclosed quote', () => {
    expect(() => splitWhereLines("NAME1 = 'OPEN")).toThrow(/unclosed quote/);
  });

  it('refuses a token longer than 72 characters', () => {
    expect(() => splitWhereLines(`NAME1 = '${'A'.repeat(80)}'`)).toThrow(
      /longer than 72/,
    );
  });
});

describe('saved destinations', () => {
  let home: string;
  const cfgFile = () => path.join(home, 'profiles', 'DEV1', 'config.json');

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-dest-'));
    fs.mkdirSync(path.dirname(cfgFile()), { recursive: true });
    fs.writeFileSync(cfgFile(), JSON.stringify({ tier: 'DEV' }));
    process.env.SC4SAP_HOME_DIR = home;
    alias.mockReturnValue('DEV1');
    dispatch.mockReset();
  });

  afterEach(() => {
    delete process.env.SC4SAP_HOME_DIR;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('without a destination and none saved, asks for one', async () => {
    const r = await handleGetRemoteTableContents(ctx, { table_name: 'T001' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/none is saved for this profile/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('without a destination, lists the saved ones most recent first', async () => {
    rememberRemoteDestination('QASCLNT200');
    rememberRemoteDestination('PRDCLNT100');
    const r = await handleGetRemoteTableContents(ctx, { table_name: 'T001' });
    expect(textOf(r)).toMatch(
      /most recent first\): PRDCLNT100, QASCLNT200\. Ask the user/,
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('saves a destination only after a successful read, keeping other keys', async () => {
    dispatch.mockResolvedValueOnce({
      result: { table: 'T001', rows: [], count: 0 },
    });
    const r = await handleGetRemoteTableContents(ctx, {
      table_name: 't001',
      destination: 'PRDCLNT100',
      where: "BUKRS = '1000'",
      max_rows: 99999,
    });
    expect(r.isError).toBe(false);
    expect(dispatch).toHaveBeenCalledWith(
      ctx.connection,
      'REMOTE_READ',
      expect.objectContaining({
        destination: 'PRDCLNT100',
        table_name: 'T001',
        options: ["BUKRS = '1000'"],
        max_rows: 5000,
        skip_rows: 0,
      }),
    );
    expect(readRemoteDestinations()).toEqual(['PRDCLNT100']);
    expect(JSON.parse(fs.readFileSync(cfgFile(), 'utf8')).tier).toBe('DEV');

    dispatch.mockRejectedValueOnce(
      new Error(
        'ZMCP_ADT_DISPATCH error (action=REMOTE_READ, subrc=4): REMOTE_READ: destination NO_SUCH_DEST_X is not defined in SM59',
      ),
    );
    const bad = await handleGetRemoteTableContents(ctx, {
      table_name: 'T001',
      destination: 'NO_SUCH_DEST_X',
    });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(
      /Error: REMOTE_READ: destination NO_SUCH_DEST_X is not defined in SM59$/,
    );
    expect(readRemoteDestinations()).toEqual(['PRDCLNT100']);
  });

  it('keeps at most 10 destinations', () => {
    for (let i = 0; i < 12; i++) rememberRemoteDestination(`D${i}`);
    const list = readRemoteDestinations();
    expect(list).toHaveLength(10);
    expect(list[0]).toBe('D11');
  });

  it('refuses a view over a blocklisted table', async () => {
    const r = await handleGetRemoteTableContents(ctx, {
      table_name: 'zv_users',
      destination: 'PRDCLNT100',
    });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/blocked: USR02/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('refuses a blocklisted table before calling SAP', async () => {
    const r = await handleGetRemoteTableContents(ctx, {
      table_name: 'usr02',
      destination: 'PRDCLNT100',
    });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/blocked: USR02/);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('count_only', () => {
  beforeEach(() => {
    alias.mockReturnValue(null);
    dispatch.mockReset();
  });

  it('counts through REMOTE_COUNT and sends no condition, mask or row cap', async () => {
    dispatch.mockResolvedValueOnce({
      result: { table: 'T001', count: 42, counted: true },
    });
    const r = await handleGetRemoteTableContents(ctx, {
      table_name: 't001',
      destination: 'PRDCLNT100',
      count_only: true,
      max_rows: 1,
      mask: { salt: 'a'.repeat(32) },
    });
    expect(r.isError).toBe(false);
    expect(JSON.parse(textOf(r))).toMatchObject({ count: 42, counted: true });
    expect(dispatch).toHaveBeenCalledWith(ctx.connection, 'REMOTE_COUNT', {
      destination: 'PRDCLNT100',
      table_name: 'T001',
    });
  });

  it('refuses a condition, a blocklisted table and a dispatcher without the action', async () => {
    const where = await handleGetRemoteTableContents(ctx, {
      table_name: 'T001',
      destination: 'D',
      count_only: true,
      where: "BUKRS = '1000'",
    });
    expect(textOf(where)).toMatch(/takes no where/);
    const blocked = await handleGetRemoteTableContents(ctx, {
      table_name: 'USR02',
      destination: 'D',
      count_only: true,
    });
    expect(textOf(blocked)).toMatch(/blocked: USR02/);
    expect(dispatch).not.toHaveBeenCalled();
    dispatch.mockRejectedValueOnce(
      new Error(
        'ZMCP_ADT_DISPATCH error (action=REMOTE_COUNT, subrc=4): Unknown action: REMOTE_COUNT',
      ),
    );
    const old = await handleGetRemoteTableContents(ctx, {
      table_name: 'T001',
      destination: 'D',
      count_only: true,
    });
    expect(textOf(old)).toMatch(/REMOTE_COUNT is not in ZMCP_ADT_DISPATCH/);
  });
});

describe('a refused read is explained from the remote DD03L', () => {
  const fail = (text: string) => () =>
    Promise.reject(
      new Error(
        `ZMCP_ADT_DISPATCH error (action=REMOTE_READ, subrc=4): REMOTE_READ: ${text}`,
      ),
    );
  const ok = async () => ({
    result: {
      rows: [
        { FIELDNAME: 'PIKMG', POSITION: '0003', LENG: '000015' },
        { FIELDNAME: '.INCLUDE', POSITION: '0002', LENG: '000000' },
        { FIELDNAME: 'VBELN', POSITION: '0001', LENG: '000010' },
        { FIELDNAME: 'BMENG', POSITION: '0004', LENG: '000500' },
      ],
    },
  });
  const BAD_WHERE = 'the WHERE condition is not valid';
  const read = async (
    text: string,
    args: object,
    second: () => Promise<any>,
  ) => {
    dispatch.mockReset();
    dispatch.mockImplementationOnce(fail(text)).mockImplementationOnce(second);
    const r = await handleGetRemoteTableContents(ctx, {
      table_name: 'ZT',
      destination: 'PRDCLNT100',
      ...args,
    });
    expect(r.isError).toBe(true);
    return textOf(r);
  };

  it('names the missing field and the fields there are, in table order', async () => {
    const t = await read(
      BAD_WHERE,
      { where: "WERKS = '1000' AND vbeln = 'WERKS2'" },
      ok,
    );
    expect(t).toMatch(
      /Not in ZT on PRDCLNT100: WERKS\. Available there: VBELN, PIKMG, BMENG/,
    );
    expect(dispatch.mock.calls[1][2]).toMatchObject({
      destination: 'PRDCLNT100',
      table_name: 'DD03L',
    });
  });

  it('names a missing entry of fields', async () => {
    const t = await read(
      'a requested field is not on ZT',
      { fields: ['VBELN', 'LGORT'] },
      ok,
    );
    expect(t).toMatch(/Not in ZT on PRDCLNT100: LGORT\./);
  });

  it('tells how to compare two fields', async () => {
    const t = await read(BAD_WHERE, { where: 'BMENG > PIKMG' }, ok);
    expect(t).toMatch(/BMENG > ZT~PIKMG/);
  });

  it('shows the lengths when a row is too long', async () => {
    const t = await read(
      'a row is longer than 512 characters - choose fewer fields',
      {},
      ok,
    );
    expect(t).toMatch(/3 fields asked for have about 525 characters/);
    expect(t).toMatch(/VBELN 10, PIKMG 15, BMENG 500/);
  });

  it('keeps the message when DD03L cannot be read, and reads nothing more for other errors', async () => {
    const t = await read(BAD_WHERE, { where: "X = '1'" }, fail('no authority'));
    expect(t).toMatch(
      /WHERE condition is not valid\. The fields of ZT could not be read/,
    );
    await read('table ZT is not available on PRDCLNT100', {}, ok);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('names a missing field behind "no database table" (newer RFC_READ_TABLE)', async () => {
    const text = 'ZT has no database table on PRDCLNT100';
    expect(await read(text, { fields: ['VBELN', 'LGORT'] }, ok)).toMatch(
      /Not in ZT on PRDCLNT100: LGORT\./,
    );
    expect(await read(text, { fields: ['VBELN'] }, ok)).toMatch(
      /Every field asked for is in DD03L/,
    );
  });

  it('names paging as a possible reason of a refused page', async () => {
    const where = "VBELN = '1'";
    expect(
      await read(BAD_WHERE, { where, max_rows: 10, skip_rows: 15 }, ok),
    ).toMatch(/multiple of max_rows/);
    expect(await read(BAD_WHERE, { where }, ok)).not.toMatch(/skip_rows/);
  });

  it('finds the fields of a condition', () => {
    expect(
      conditionFields(
        "vbeln IN ('A','B') AND ( /ABC/F1 GE 5 OR T~MATNR LIKE 'X AND Y%' ) AND NOT BMENG IS NULL",
      ),
    ).toEqual(['VBELN', '/ABC/F1', 'MATNR', 'BMENG']);
  });
});

describe('dispatchErrorText', () => {
  it('explains a dispatcher without the action', () => {
    expect(
      dispatchErrorText(
        new Error(
          'ZMCP_ADT_DISPATCH error (action=REMOTE_READ, subrc=4): Unknown action: REMOTE_READ',
        ),
      ),
    ).toMatch(/Upload the current dispatcher source/);
  });
});
