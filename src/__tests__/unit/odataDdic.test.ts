const dispatch = jest.fn();
const ecc = jest.fn();
jest.mock('../../lib/odataRfc', () => ({
  callDispatch: (...a: unknown[]) => dispatch(...a),
  callDdicDoma: (...a: unknown[]) => ecc('DOMA', ...a),
  callDdicActivate: (...a: unknown[]) => ecc('ACTIVATE', ...a),
}));

import { handleUpdateDataElement } from '../../handlers/data_element/high/handleUpdateDataElement';
import { handleCreateDomain } from '../../handlers/domain/high/handleCreateDomain';
import { handleGetDomain } from '../../handlers/domain/high/handleGetDomain';
import { handleUpdateDomain } from '../../handlers/domain/high/handleUpdateDomain';
import { handleReadDomain } from '../../handlers/domain/readonly/handleReadDomain';
import { handleDeleteStructure } from '../../handlers/structure/high/handleDeleteStructure';
import { handleDeleteTable } from '../../handlers/table/high/handleDeleteTable';
import { usesDdicBridge } from '../../lib/ddicDispatch';

const context = { connection: {}, logger: undefined } as any;
const text = (r: any) => r.content[0].text as string;
const saved = { ...process.env };

const ok = (result: object = {}) => ({
  result: { subrc: 0, message: 'ok', result: JSON.stringify(result) },
});
const sentParams = () => dispatch.mock.calls.map((c) => c[2]);

beforeEach(() => {
  process.env.SAP_SOURCE_BACKEND = 'odata';
  process.env.SAP_VERSION = 'S4';
  delete process.env.SAP_RFC_BACKEND;
  delete process.env.SAP_CONNECTION_TYPE;
  dispatch.mockReset().mockResolvedValue(ok());
  ecc.mockReset().mockResolvedValue({ subrc: 0, message: '', result: {} });
});
afterAll(() => {
  process.env = saved;
});

const domain = { domain_name: 'zd', package_name: '$TMP' };

it('chooses the bridge by system and source backend', () => {
  expect(usesDdicBridge()).toBe(true);
  process.env.SAP_SOURCE_BACKEND = 'adt';
  expect(usesDdicBridge()).toBe(false);
  process.env.SAP_VERSION = 'ECC';
  expect(usesDdicBridge()).toBe(true);
});

it('S/4 odata: creates and activates through Dispatch', async () => {
  const result: any = await handleCreateDomain(context, domain);
  expect(JSON.parse(text(result))).toMatchObject({
    success: true,
    path: 's4-odata-dispatch',
  });
  expect(dispatch.mock.calls.map((c) => c[1])).toEqual(['SOURCE', 'SOURCE']);
  expect(sentParams()).toMatchObject([
    { action: 'DDIC', fm: 'DOMA', op: 'CREATE', name: 'ZD' },
    { action: 'DDIC', fm: 'ACTIVATE', type: 'DOMA', name: 'ZD' },
  ]);
  expect(ecc).not.toHaveBeenCalled();
});

it('ECC odata keeps the Ddic function imports', async () => {
  process.env.SAP_VERSION = 'ECC';
  await handleCreateDomain(context, domain);
  expect(ecc).toHaveBeenCalledTimes(2);
  expect(dispatch).not.toHaveBeenCalled();
});

it('S/4 update sends only the passed domain attributes', async () => {
  await handleUpdateDomain(context, { ...domain, description: 'New' });
  const [update] = sentParams();
  expect(update.replace_values).toBe('');
  expect(JSON.parse(update.payload_json)).toEqual({
    dd01v: { DOMNAME: 'ZD', DDTEXT: 'New' },
  });

  dispatch.mockClear();
  await handleUpdateDomain(context, {
    ...domain,
    fixed_values: [{ low: 'A', text: 'a' }],
  });
  expect(sentParams()[0].replace_values).toBe('X');
});

it('S/4 update sends only the passed data element attributes', async () => {
  await handleUpdateDataElement(context, {
    data_element_name: 'ze',
    package_name: '$TMP',
    type_name: 'zd',
    field_label_short: 'S',
  } as any);
  expect(JSON.parse(sentParams()[0].payload_json)).toEqual({
    dd04v: {
      ROLLNAME: 'ZE',
      DOMNAME: 'ZD',
      SCRTEXT_S: 'S',
      SCRLEN1: '10',
    },
  });
});

it('reports a refusal from SAP and stops before activation', async () => {
  dispatch.mockResolvedValue({
    result: { subrc: 8, message: 'would be lost: AUTHCLASS', result: '' },
  });
  await expect(handleUpdateDomain(context, domain)).rejects.toThrow(
    /would be lost/,
  );
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('never takes an answer without a return code as success', async () => {
  dispatch.mockResolvedValue({ result: {} });
  const result: any = await handleGetDomain(context, { domain_name: 'zd' });
  expect(result.isError).toBe(true);
});

it('DeleteStructure asks SAP to delete a structure only', async () => {
  await handleDeleteStructure(context, { structure_name: 'zs' });
  expect(sentParams()[0]).toMatchObject({
    fm: 'TABL',
    op: 'DELETE',
    expect: 'INTTAB',
  });
});

it('DeleteTable asks SAP to delete a transparent table only', async () => {
  await handleDeleteTable(context, { table_name: 'zt' });
  expect(sentParams()[0]).toMatchObject({
    fm: 'TABL',
    op: 'DELETE',
    expect: 'TRANSP',
  });
});

it('S/4 odata: a data element can take a built-in type', async () => {
  await handleUpdateDataElement(context, {
    data_element_name: 'ze',
    package_name: '$TMP',
    type_kind: 'predefinedAbapType',
    data_type: 'char',
    length: 10,
  } as any);
  expect(JSON.parse(sentParams()[0].payload_json).dd04v).toMatchObject({
    DOMNAME: '',
    DATATYPE: 'CHAR',
    LENG: '000010',
  });
});

it('ECC odata: a built-in type data element is still refused', async () => {
  process.env.SAP_VERSION = 'ECC';
  await expect(
    handleUpdateDataElement(context, {
      data_element_name: 'ze',
      package_name: '$TMP',
      type_kind: 'predefinedAbapType',
      data_type: 'char',
      length: 10,
    } as any),
  ).rejects.toThrow(/S\/4 odata also/);
  expect(ecc).not.toHaveBeenCalled();
  expect(dispatch).not.toHaveBeenCalled();
});

it('ReadDomain uses the bridge and reports a missing object', async () => {
  dispatch.mockResolvedValue(ok({ name: 'ZD' }));
  const found: any = await handleReadDomain(context, { domain_name: 'zd' });
  expect(JSON.parse(text(found))).toMatchObject({
    domain_name: 'ZD',
    source_code: '{"name":"ZD"}',
    metadata: null,
  });
  dispatch.mockResolvedValue({
    result: { subrc: 4, message: 'not in DD01L', result: '' },
  });
  const missing: any = await handleReadDomain(context, { domain_name: 'zd' });
  expect(missing.isError).toBe(true);
});
