import {
  handleCreateProgramVariant,
  TOOL_DEFINITION,
  variantDiffers,
} from '../../handlers/program/high/handleCreateProgramVariant';
import { callDispatch } from '../../lib/rfcBackend';

jest.mock('../../lib/rfcBackend', () => ({ callDispatch: jest.fn() }));

const dispatch = callDispatch as jest.Mock;
const ctx = { connection: {} as any, logger: undefined } as any;
const ARGS = {
  program_name: 'zsd_report',
  variant_name: 'test_1',
  values: [
    { name: 'p_werks', low: '1000' },
    { name: 'S_ERDAT', low: '20261101', high: '20261130' },
  ],
};
const stored = (over: object = {}) => ({
  program: 'ZSD_REPORT',
  variant: 'TEST_1',
  client: '300',
  created: true,
  read_back: true,
  unsent: ['P_LAYOUT'],
  values: [
    { name: 'P_WERKS', kind: 'P', sign: '', option: '', low: '1000', high: '' },
    {
      name: 'S_ERDAT',
      kind: 'S',
      sign: 'I',
      option: 'BT',
      low: '20261101',
      high: '20261130',
    },
  ],
  ...over,
});
const run = async (args: object) => {
  const r = await handleCreateProgramVariant(ctx, args);
  return { isError: r.isError, text: r.content[0].text as string };
};

beforeEach(() => dispatch.mockReset());

describe('CreateProgramVariant', () => {
  it('is marked as a write', () => {
    expect(TOOL_DEFINITION.description).toMatch(/^\[writes/);
  });

  it('sends names in capitals, overwrite off, and answers what SAP holds', async () => {
    dispatch.mockResolvedValueOnce({ result: stored() });
    const r = await run(ARGS);
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toEqual(stored());
    expect(dispatch).toHaveBeenCalledWith(
      ctx.connection,
      'VARIANT_CREATE',
      expect.objectContaining({
        program: 'ZSD_REPORT',
        variant: 'TEST_1',
        overwrite: '',
        values: [
          { name: 'P_WERKS', low: '1000', high: '', sign: '', option: '' },
          expect.objectContaining({ name: 'S_ERDAT', high: '20261130' }),
        ],
      }),
    );
  });

  it('overwrites only on an explicit true', async () => {
    for (const [given, sent] of [
      [true, 'X'],
      ['true', ''],
      [undefined, ''],
    ]) {
      dispatch.mockResolvedValueOnce({ result: stored() });
      await run({ ...ARGS, overwrite: given });
      expect(dispatch.mock.calls.at(-1)[2].overwrite).toBe(sent);
    }
  });

  it('names the fields SAP did not store as asked', async () => {
    const s = stored();
    s.values[0].low = '2000';
    dispatch.mockResolvedValueOnce({ result: s });
    expect(JSON.parse((await run(ARGS)).text).differs).toEqual(['P_WERKS']);
    expect(variantDiffers([{ name: 'P_X', low: '' }], [])).toEqual([]);
    expect(variantDiffers([{ name: 'P_X', low: 'X' }], [])).toEqual(['P_X']);
  });

  it('says so when a saved variant could not be read back', async () => {
    dispatch.mockResolvedValueOnce({
      result: stored({ read_back: false, values: [] }),
    });
    const r = await run(ARGS);
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/could not be read back/);
    expect(r.text).not.toMatch(/differs/);
  });

  it('refuses bad input before SAP is asked', async () => {
    const bad: [object, RegExp][] = [
      [{ program_name: 'RSUSR002' }, /not a customer program/],
      [{ program_name: '' }, /program_name is required/],
      [{ variant_name: 'SAP&TEST' }, /variant_name/],
      [{ variant_name: 'A'.repeat(15) }, /variant_name/],
      [{ description: 'x'.repeat(31) }, /30 characters/],
      [{ values: [] }, /values is required/],
      [{ values: [{ name: 'TOO_LONG_1' }] }, /field name/],
      [{ values: [{ name: 'P_X', low: 'x'.repeat(46) }] }, /45 characters/],
    ];
    for (const [over, why] of bad) {
      const r = await run({ ...ARGS, ...over });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(why);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('names an old dispatcher and passes a refusal on without the frame', async () => {
    const frame = (n: number, t: string) =>
      new Error(
        `ZMCP_ADT_DISPATCH error (action=VARIANT_CREATE, subrc=${n}): ${t}`,
      );
    dispatch.mockRejectedValueOnce(frame(4, 'Unknown action: VARIANT_CREATE'));
    expect((await run(ARGS)).text).toMatch(/Upload the current dispatcher/);
    const text =
      'VARIANT_CREATE: variant TEST_1 of ZSD_REPORT exists already in client 300 - nothing was changed';
    dispatch.mockRejectedValueOnce(frame(4, text));
    expect(await run(ARGS)).toEqual({ isError: true, text });
  });
});
