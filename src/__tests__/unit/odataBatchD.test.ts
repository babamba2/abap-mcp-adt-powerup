const dispatch = jest.fn();
jest.mock('../../lib/rfcBackend', () => ({
  callDispatch: (...a: unknown[]) => dispatch(...a),
}));

import { handleGetWhereUsed } from '../../handlers/system/readonly/handleGetWhereUsed';
import { handleRuntimeAnalyzeDump } from '../../handlers/system/readonly/handleRuntimeAnalyzeDump';
import { handleRuntimeListDumps } from '../../handlers/system/readonly/handleRuntimeListDumps';
import { buildDumpId } from '../../lib/legacyDumps';
import { parseDumpId } from '../../lib/sourceDiag';

const context = { connection: {}, logger: undefined } as any;
const body = (r: any) => JSON.parse(r.content[0].text);
const saved = process.env.SAP_SOURCE_BACKEND;
const key = {
  datum: '20261211',
  uzeit: '010203',
  ahost: 'host_DEV_00',
  uname: 'TESTER',
  mandt: '100',
  modno: '7',
};
const row = {
  ...key,
  runtime_error: 'COMPUTE_INT_ZERODIVIDE',
  program: 'ZP',
  include: 'ZP_F01',
  line: '2',
};

beforeEach(() => {
  process.env.SAP_SOURCE_BACKEND = 'odata';
  dispatch.mockReset();
});
afterAll(() => {
  if (saved === undefined) delete process.env.SAP_SOURCE_BACKEND;
  else process.env.SAP_SOURCE_BACKEND = saved;
});

it('where-used goes through SOURCE and reports a capped list', async () => {
  dispatch.mockResolvedValue({
    result: {
      references: [
        { name: 'ZP', type: 'PROG/P', include: 'ZP', package_name: 'ZPKG' },
      ],
      truncated: true,
    },
  });
  const r: any = await handleGetWhereUsed(context, {
    object_name: 'zt',
    object_type: 'table',
  });
  const out = r.content[0].json;
  expect(dispatch.mock.calls[0][2]).toMatchObject({
    action: 'WHERE_USED',
    object_name: 'zt',
  });
  expect(out.references[0].package_name).toBe('ZPKG');
  expect(out.notes.join(' ')).toMatch(/incomplete/);
});

it('an answer without the list is an error, not "no references"', async () => {
  dispatch.mockResolvedValue({ result: {} });
  const r: any = await handleGetWhereUsed(context, {
    object_name: 'zt',
    object_type: 'table',
  });
  expect(r.isError).toBe(true);
});

it('dump id round trip', async () => {
  expect(parseDumpId(buildDumpId(key))).toEqual(key);
  expect(() => parseDumpId('694AB694097211F1929806D06D234D38')).toThrow();
});

it('lists dumps and opens one with a source excerpt', async () => {
  dispatch.mockResolvedValue({ result: { dumps: [row], truncated: false } });
  const list = body(await handleRuntimeListDumps(context, {}));
  expect(list.dumps[0].dump_id).toBe(buildDumpId(key));

  dispatch.mockImplementation((_c, _a, p: any) =>
    Promise.resolve({
      result:
        p.action === 'DUMPS'
          ? { dumps: [row] }
          : { source: 'a\nx = 1 / 0.\nc' },
    }),
  );
  const one = body(
    await handleRuntimeAnalyzeDump(context, {
      dump_id: list.dumps[0].dump_id,
    }),
  );
  expect(one.summary.runtimeError).toBe('COMPUTE_INT_ZERODIVIDE');
  expect(one.source_excerpt).toContain('>2 x = 1 / 0.');
});
