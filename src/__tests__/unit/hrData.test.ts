import { handleGetRemoteJobLog } from '../../handlers/system/readonly/handleGetRemoteJobLog';
import { handleGetRemoteTableContents } from '../../handlers/table/readonly/handleGetRemoteTableContents';
import { legacyTableRead } from '../../lib/legacyTableRead';
import {
  explainHrRefusal,
  hrDataAllowed,
  isHrTable,
} from '../../lib/policy/hrData';
import { checkTables } from '../../lib/policy/tableBlocklist';
import { applyProfile } from '../../lib/profile';
import { callDispatch } from '../../lib/rfcBackend';

jest.mock('../../lib/rfcBackend', () => ({ callDispatch: jest.fn() }));
jest.mock('../../handlers/system/readonly/handleGetSqlQuery', () => ({
  checkViewBases: jest.fn(async () => undefined),
}));

const dispatch = callDispatch as jest.Mock;
const ctx = { connection: {} as any, logger: undefined } as any;
const saved = { ...process.env };
const tablesOf = (names: string[]) => checkTables(names).map((h) => h.table);

beforeEach(() => {
  dispatch.mockReset();
  delete process.env.MCP_HR_DATA;
  delete process.env.MCP_ALLOW_TABLE;
});
afterAll(() => {
  process.env = saved;
});

describe('MCP_HR_DATA', () => {
  it.each([undefined, '', 'block', 'off', 'true', 'X', 'allowed'])(
    'stays closed for %p',
    (v) => {
      if (v !== undefined) process.env.MCP_HR_DATA = v;
      expect(hrDataAllowed()).toBe(false);
    },
  );

  it('opens only for allow', () => {
    process.env.MCP_HR_DATA = ' Allow ';
    expect(hrDataAllowed()).toBe(true);
  });

  it('a value of the launching shell does not survive a profile', () => {
    process.env.MCP_HR_DATA = 'allow';
    applyProfile({
      alias: 'T',
      sourcePath: '',
      envVars: {},
      tier: 'DEV',
      readonly: false,
      legacy: false,
    });
    expect(hrDataAllowed()).toBe(false);
  });

  it('knows the custom infotypes and the administrator table of the HR category', () => {
    for (const t of ['PD9001', 'T526']) expect(isHrTable(t)).toBe(true);
    expect(isHrTable('T526X')).toBe(false);
  });

  it('knows HR tables by name, not every PA*', () => {
    for (const t of ['PA0008', 'pb0002', 'HRP1001', 'PCL2', 'CATSDB', 'TEVEN'])
      expect(isHrTable(t)).toBe(true);
    for (const t of ['PAYR', 'PARTNER', 'VBAK', 'PATCHHIST'])
      expect(isHrTable(t)).toBe(false);
  });

  it.each(['minimal', 'standard', 'strict', 'off'])(
    'blocked: HR tables are refused with blocklist %s',
    (profile) => {
      process.env.MCP_BLOCKLIST_PROFILE = profile;
      expect(tablesOf(['PA0008', 'HRP1000', 'CATSDB', 'MARA'])).toEqual([
        'PA0008',
        'HRP1000',
        'CATSDB',
      ]);
    },
  );

  it('blocked: blocklist off still opens everything that is not HR', () => {
    process.env.MCP_BLOCKLIST_PROFILE = 'off';
    expect(tablesOf(['PAYR', 'PARTNER', 'KNA1', 'USR02'])).toEqual([]);
  });

  it('allowed: only the HR category steps aside', () => {
    process.env.MCP_HR_DATA = 'allow';
    process.env.MCP_BLOCKLIST_PROFILE = 'standard';
    expect(tablesOf(['PA0008', 'HRP1000', 'KNA1', 'USR02', 'PAYR'])).toEqual([
      'KNA1',
      'USR02',
      'PAYR',
    ]);
  });

  it('is sent to SAP by every dispatcher read, and only when allowed', async () => {
    process.env.MCP_BLOCKLIST_PROFILE = 'standard';
    const readAll = async () => {
      dispatch.mockReset();
      dispatch.mockResolvedValue({ result: { rows: [], count: 0, lines: [] } });
      await legacyTableRead({} as any, { table: 'T001', maxRows: 1 });
      const remote = { table_name: 'T001', destination: 'D' };
      await handleGetRemoteTableContents(ctx, remote);
      await handleGetRemoteTableContents(ctx, { ...remote, count_only: true });
      await handleGetRemoteJobLog(ctx, {
        destination: 'D',
        jobname: 'J',
        jobcount: '1',
      });
      return dispatch.mock.calls.map((c) => [c[1], c[2].allow_hr]);
    };
    const actions = [
      'TABLE_READ',
      'REMOTE_READ',
      'REMOTE_COUNT',
      'REMOTE_JOBLOG',
    ];
    expect(await readAll()).toEqual(actions.map((a) => [a, undefined]));
    process.env.MCP_HR_DATA = 'allow';
    expect(await readAll()).toEqual(actions.map((a) => [a, 'X']));
  });

  it('a refusal names the setting, or the old dispatcher', () => {
    const why =
      'REMOTE_READ: table ZT holds HR data (personal data) and is not readable';
    expect(explainHrRefusal(why)).toMatch(/Only the user changes it/);
    process.env.MCP_HR_DATA = 'allow';
    expect(explainHrRefusal(why)).toMatch(/does not know it yet/);
    expect(explainHrRefusal('table ZT is not available on D')).toBe(
      'table ZT is not available on D',
    );
  });
});
