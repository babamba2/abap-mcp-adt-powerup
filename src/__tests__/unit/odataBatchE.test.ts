const dispatch = jest.fn();
jest.mock('../../lib/rfcBackend', () => ({
  callDispatch: (...a: unknown[]) => dispatch(...a),
}));

import { handleReadBehaviorDefinition } from '../../handlers/behavior_definition/readonly/handleReadBehaviorDefinition';
import { handleReadBehaviorImplementation } from '../../handlers/behavior_implementation/readonly/handleReadBehaviorImplementation';
import { handleGetView } from '../../handlers/view/high/handleGetView';
import { searchSource } from '../../lib/sourceBackend';

const context = { connection: {}, logger: undefined } as any;
const saved = process.env.SAP_SOURCE_BACKEND;

beforeEach(() => {
  process.env.SAP_SOURCE_BACKEND = 'odata';
  dispatch.mockReset();
});
afterAll(() => {
  if (saved === undefined) delete process.env.SAP_SOURCE_BACKEND;
  else process.env.SAP_SOURCE_BACKEND = saved;
});

it('GetView reads the DDL source and reports the delivered version', async () => {
  dispatch.mockResolvedValue({
    result: { source: 'define view a\n{}', version: 'A' },
  });
  const r: any = await handleGetView(context, {
    view_name: 'zi_a',
    version: 'inactive',
  });
  expect(dispatch.mock.calls[0][2]).toMatchObject({
    type: 'DDLS',
    name: 'ZI_A',
    version: 'I',
  });
  expect(JSON.parse(r.content[0].text)).toMatchObject({
    version: 'active',
    view_data: 'define view a\r\n{}',
  });
});

it('a behavior implementation carries the local handler classes', async () => {
  dispatch.mockImplementation((_c, _a, p) =>
    Promise.resolve({ result: { source: p.type, version: 'A' } }),
  );
  const r: any = await handleReadBehaviorImplementation(context, {
    behavior_implementation_name: 'zbp_a',
  });
  expect(JSON.parse(r.content[0].text)).toMatchObject({
    source_code: 'CLAS',
    local_implementations: 'CCIMP',
  });
});

it('a behavior definition without data is an error, not an empty source', async () => {
  dispatch.mockResolvedValue({
    result: { subrc: 0, message: '', result: '{}' },
  });
  const a: any = await handleReadBehaviorDefinition(context, {
    behavior_definition_name: 'zi_a',
  });
  expect(a.isError).toBe(true);
  expect(a.content[0].text).toContain('returned no data');
});

it('SearchObject maps the CDS and RAP types', async () => {
  dispatch.mockResolvedValue({
    result: { results: [{ name: 'ZI_A', type: 'BDEF', package: 'ZP' }] },
  });
  const r = await searchSource({} as any, 'zi_*', 'BDEF/BDO', 10);
  expect(dispatch.mock.calls[0][2]).toMatchObject({ type: 'BDEF' });
  expect(r.results[0].type).toBe('BDEF/BDO');
});
