import { handleCreateDataElement } from '../../handlers/data_element/high/handleCreateDataElement';
import { handleUpdateDataElement } from '../../handlers/data_element/high/handleUpdateDataElement';
import { handleUpdateDomain } from '../../handlers/domain/high/handleUpdateDomain';
import { handleUpdateStructure } from '../../handlers/structure/high/handleUpdateStructure';
import { buildAlterPayload } from '../../handlers/table/high/alterFieldsEcc';
import { handleUpdateTable } from '../../handlers/table/high/handleUpdateTable';
import * as rfc from '../../lib/rfcBackend';

jest.mock('../../lib/rfcBackend', () => ({
  ...jest.requireActual('../../lib/rfcBackend'),
  callDdicTabl: jest.fn(async () => ({ subrc: 0, message: '', result: {} })),
  callDdicDoma: jest.fn(async () => ({ subrc: 0, message: '', result: {} })),
  callDdicDtel: jest.fn(async () => ({ subrc: 0, message: '', result: {} })),
  callDdicActivate: jest.fn(async () => ({
    subrc: 0,
    message: '',
    result: {},
  })),
}));

const context = { connection: {}, logger: undefined } as any;

describe('ECC DDIC update', () => {
  const version = process.env.SAP_VERSION;
  beforeEach(() => {
    process.env.SAP_VERSION = 'ECC';
    jest.clearAllMocks();
  });
  afterAll(() => {
    if (version === undefined) delete process.env.SAP_VERSION;
    else process.env.SAP_VERSION = version;
  });

  it('domain: sends only the passed attributes, as MERGE', async () => {
    await handleUpdateDomain(context, {
      domain_name: 'zdo_x',
      package_name: '$TMP',
      description: 'new text',
    } as any);
    const [, action, params] = (rfc.callDdicDoma as jest.Mock).mock.calls[0];
    expect(action).toBe('MERGE');
    expect(JSON.parse(params.payload_json)).toEqual({
      dd01v: { DOMNAME: 'ZDO_X', DDTEXT: 'new text' },
    });
  });

  it('data element: a description change needs no type_name', async () => {
    await handleUpdateDataElement(context, {
      data_element_name: 'zde_x',
      package_name: '$TMP',
      description: 'new text',
      set_get_parameter: 'mat',
      search_help: 'zsh_x',
      search_help_parameter: 'matnr',
    } as any);
    const [, action, params] = (rfc.callDdicDtel as jest.Mock).mock.calls[0];
    expect(action).toBe('MERGE');
    expect(JSON.parse(params.payload_json)).toEqual({
      dd04v: {
        ROLLNAME: 'ZDE_X',
        DDTEXT: 'new text',
        MEMORYID: 'MAT',
        SHLPNAME: 'ZSH_X',
        SHLPFIELD: 'MATNR',
      },
    });
  });

  it('data element: create keeps the SET/GET parameter', async () => {
    await handleCreateDataElement(context, {
      data_element_name: 'zde_x',
      package_name: '$TMP',
      type_name: 'zdo_x',
      set_get_parameter: 'mat',
    } as any);
    const [, , params] = (rfc.callDdicDtel as jest.Mock).mock.calls[0];
    expect(JSON.parse(params.payload_json).dd04v.MEMORYID).toBe('MAT');
  });

  it.each([
    ['UpdateTable', handleUpdateTable, { table_name: 'zt_x' }],
    ['UpdateStructure', handleUpdateStructure, { structure_name: 'zt_x' }],
  ])('%s: adds fields through ALTER_FIELDS', async (_n, handler, args) => {
    await (handler as any)(context, {
      ...args,
      transport_request: 'K900001',
      add_fields: [{ name: 'zfld', data_element: 'matnr' }],
    });
    const [, action, params] = (rfc.callDdicTabl as jest.Mock).mock.calls[0];
    expect(action).toBe('ALTER_FIELDS');
    expect(params.transport).toBe('K900001');
    expect(JSON.parse(params.payload_json).add).toEqual([
      expect.objectContaining({ FIELDNAME: 'ZFLD', ROLLNAME: 'MATNR' }),
    ]);
    expect(rfc.callDdicActivate).toHaveBeenCalledTimes(1);
  });

  it('does not activate when the server refuses, and names an old FM', async () => {
    (rfc.callDdicTabl as jest.Mock).mockRejectedValueOnce(
      new Error('Unknown action: ALTER_FIELDS. Use CREATE / UPDATE / DELETE.'),
    );
    await expect(
      handleUpdateTable(context, {
        table_name: 'ZT_X',
        add_fields: [{ name: 'ZFLD', data_type: 'CHAR', length: 1 }],
      } as any),
    ).resolves.toMatchObject({ isError: true });
    expect(rfc.callDdicActivate).not.toHaveBeenCalled();
  });

  it('sends only the named attributes of a change, and no data loss', () => {
    expect(
      buildAlterPayload(
        {
          change_fields: [{ name: 'a', length: 20, key: false }],
          remove_fields: ['b'],
        },
        'ZT_X',
      ),
    ).toEqual({
      add: [],
      change: [{ FIELDNAME: 'A', LENG: '20', KEYFLAG: '-' }],
      remove: ['B'],
      allow_data_loss: '',
    });
  });

  it('refuses nothing to do, one field twice and an empty change', () => {
    expect(() => buildAlterPayload({}, 'ZT_X')).toThrow(/add_fields/);
    expect(() =>
      buildAlterPayload(
        { change_fields: [{ name: 'A', length: 2 }], remove_fields: ['a'] },
        'ZT_X',
      ),
    ).toThrow(/repeated/);
    expect(() =>
      buildAlterPayload({ change_fields: [{ name: 'A' }] }, 'ZT_X'),
    ).toThrow(/at least one/);
  });
});
