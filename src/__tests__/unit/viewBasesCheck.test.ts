import { checkViewBases } from '../../handlers/system/readonly/handleGetSqlQuery';
import { aggregateExempt } from '../../lib/policy/tableBlocklist';

let dd26s: () => Promise<unknown>;
jest.mock('../../lib/clients', () => ({
  createAdtClient: () => ({
    getUtils: () => ({ getSqlQuery: () => dd26s() }),
  }),
}));

/** A data preview answer holding DD26S rows (view name, base table). */
const answer = (pairs: [string, string][]) => async () => {
  const column = (name: string, values: string[]) =>
    `<dataPreview:columns><dataPreview:metadata dataPreview:name="${name}" dataPreview:type="C"/><dataPreview:dataSet>${values.map((v) => `<dataPreview:data>${v}</dataPreview:data>`).join('')}</dataPreview:dataSet></dataPreview:columns>`;
  return {
    status: 200,
    data: `<dataPreview:tableData>${column(
      'VIEWNAME',
      pairs.map((p) => p[0]),
    )}${column(
      'TABNAME',
      pairs.map((p) => p[1]),
    )}</dataPreview:tableData>`,
  };
};

const connection = (authType: string) =>
  ({ getConfig: () => ({ authType }) }) as never;

describe('checkViewBases', () => {
  const profile = process.env.MCP_BLOCKLIST_PROFILE;
  beforeAll(() => {
    process.env.MCP_BLOCKLIST_PROFILE = 'standard';
  });
  afterAll(() => {
    process.env.MCP_BLOCKLIST_PROFILE = profile;
  });

  it('refuses an aggregate through a view over an HR table, lets one over a plain table pass', async () => {
    const sql = 'SELECT COUNT(*) FROM ZV_PAY WHERE BET01 > 5000';
    const exempt = (all: string[]) => aggregateExempt(sql, all);
    dd26s = answer([['ZV_PAY', 'PA0008']]);
    await expect(
      checkViewBases(connection('basic'), ['ZV_PAY'], false, undefined, exempt),
    ).rejects.toThrow('PA0008');
    dd26s = answer([['ZV_PAY', 'ZPLAIN']]);
    await expect(
      checkViewBases(connection('basic'), ['ZV_PAY'], false, undefined, exempt),
    ).resolves.toBeUndefined();
  });

  it('refuses when DD26S cannot be read, except on ABAP Cloud and an old dispatcher', async () => {
    dd26s = async () => {
      throw new Error('no authorization for DD26S');
    };
    await expect(
      checkViewBases(connection('basic'), ['ZV_A'], false),
    ).rejects.toThrow('could not be checked');
    await expect(
      checkViewBases(connection('jwt'), ['ZV_A'], false),
    ).resolves.toBeUndefined();
    dd26s = async () => {
      throw new Error('TABLE_READ: table DD26S is not allowed');
    };
    await expect(
      checkViewBases(connection('basic'), ['ZV_A'], false),
    ).resolves.toBeUndefined();
  });
});
