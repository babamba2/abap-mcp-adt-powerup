const dispatch = jest.fn();
jest.mock('../../lib/rfcBackend', () => ({
  callDispatch: (...a: unknown[]) => dispatch(...a),
}));

import { handleGetClass } from '../../handlers/class/high/handleGetClass';
import { handleCreateGuiStatus as createStatusLow } from '../../handlers/gui_status/low/handleCreateGuiStatus';
import { handleDeleteGuiStatus as deleteStatusLow } from '../../handlers/gui_status/low/handleDeleteGuiStatus';
import { handleUpdateGuiStatus as updateStatusLow } from '../../handlers/gui_status/low/handleUpdateGuiStatus';
import { handleGetInterface } from '../../handlers/interface/high/handleGetInterface';
import { handleCreateScreen as createScreenLow } from '../../handlers/screen/low/handleCreateScreen';
import { handleDeleteScreen as deleteScreenLow } from '../../handlers/screen/low/handleDeleteScreen';
import { handleUpdateScreen as updateScreenLow } from '../../handlers/screen/low/handleUpdateScreen';
import { handleGetScreensList } from '../../handlers/screen/readonly/handleGetScreensList';
import { handleGetTransaction } from '../../handlers/system/readonly/handleGetTransaction';
import { handleGetTransport } from '../../handlers/transport/readonly/handleGetTransport';
import { handleListTransports } from '../../handlers/transport/readonly/handleListTransports';

const context = { connection: {}, logger: undefined } as any;
const text = (r: any) => r.content[0].text as string;
const saved = process.env.SAP_SOURCE_BACKEND;

beforeEach(() => {
  process.env.SAP_SOURCE_BACKEND = 'odata';
  dispatch.mockReset();
});
afterAll(() => {
  if (saved === undefined) delete process.env.SAP_SOURCE_BACKEND;
  else process.env.SAP_SOURCE_BACKEND = saved;
});

describe('odata mode: low-level screen / status writes are refused', () => {
  const screen = { program_name: 'zp', screen_number: '0100' };
  const status = { program_name: 'zp', status_name: 's', lock_handle: 'x' };
  const cases: Array<[string, () => Promise<any>]> = [
    [
      'CreateScreenLow',
      () => createScreenLow(context, { ...screen, skip_check: true }),
    ],
    [
      'UpdateScreenLow',
      () =>
        updateScreenLow(context, {
          ...screen,
          dynpro_data: '{}',
          lock_handle: 'x',
          skip_check: true,
        }),
    ],
    [
      'DeleteScreenLow',
      () => deleteScreenLow(context, { ...screen, lock_handle: 'x' }),
    ],
    ['CreateGuiStatusLow', () => createStatusLow(context, status)],
    [
      'UpdateGuiStatusLow',
      () => updateStatusLow(context, { ...status, cua_data: '{}' }),
    ],
    ['DeleteGuiStatusLow', () => deleteStatusLow(context, status)],
  ];

  it.each(cases)('%s', async (_name, call) => {
    const result = await call();
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/Nothing was written/);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('odata reads', () => {
  it('GetClass and GetInterface keep their response shape', async () => {
    dispatch.mockImplementation(async (_c, _a, p) => ({
      result: { type: p.type, source: 'a.\nb.' },
    }));
    const cls = await handleGetClass(context, { class_name: 'zcl_a' });
    expect(JSON.parse(text(cls))).toMatchObject({
      class_name: 'ZCL_A',
      source_code: 'a.\r\nb.',
      status: 200,
    });
    const intf = await handleGetInterface(context, { interface_name: 'zif_a' });
    expect(JSON.parse(text(intf))).toMatchObject({
      interface_name: 'ZIF_A',
      interface_data: 'a.\r\nb.',
    });
    expect(dispatch.mock.calls.map((c) => c[2].type)).toEqual(['CLAS', 'INTF']);
  });

  it('GetScreensList lists the numbers', async () => {
    dispatch.mockResolvedValue({
      result: { screens: ['0100', '1000'], truncated: false },
    });
    const result = await handleGetScreensList(context, { program_name: 'zp' });
    expect(JSON.parse(text(result))).toEqual({
      success: true,
      program_name: 'ZP',
      total_screens: 2,
      screens: [{ screen_number: '0100' }, { screen_number: '1000' }],
    });
  });

  it('does not turn an unreadable answer into an empty list', async () => {
    dispatch.mockResolvedValue({ result: {} });
    const result: any = await handleGetScreensList(context, {
      program_name: 'zp',
    });
    expect(result.isError).toBe(true);
  });

  const header = (trkorr: string, strkorr: string) => ({
    trkorr,
    strkorr,
    trfunction: strkorr ? 'S' : 'K',
    trstatus: 'D',
    tarsystem: '',
    as4user: 'U',
    as4date: '20261211',
    as4time: '101500',
    as4text: `text ${trkorr}`,
  });

  it('GetTransport builds request, tasks and objects', async () => {
    dispatch.mockResolvedValue({
      result: {
        headers: [header('DEVK1', ''), header('DEVK2', 'DEVK1')],
        objects: [
          {
            trkorr: 'DEVK2',
            as4pos: '000001',
            pgmid: 'R3TR',
            object: 'PROG',
            lockflag: 'X',
            obj_name: 'ZP',
          },
        ],
        truncated: false,
      },
    });
    const result: any = await handleGetTransport(context, {
      transport_number: 'devk1',
    });
    expect(JSON.parse(text(result))).toMatchObject({
      transport: {
        number: 'DEVK1',
        description: 'text DEVK1',
        changed_at: '2026-12-11T10:15:00',
      },
      objects: [{ name: 'ZP', type: 'PROG', position: 1 }],
      tasks: [{ number: 'DEVK2', description: 'text DEVK2' }],
      object_count: 1,
      task_count: 1,
    });
  });

  it('GetTransport reports an unknown request', async () => {
    dispatch.mockRejectedValue(
      new Error('ZMCP_ADT_DISPATCH error (action=SOURCE, subrc=4): x'),
    );
    await expect(
      handleGetTransport(context, { transport_number: 'DEVK9' }),
    ).rejects.toThrow(/not found/);
  });

  it('ListTransports lists newest first and says when cut', async () => {
    dispatch.mockResolvedValue({
      result: {
        headers: [header('DEVK1', ''), header('DEVK3', '')],
        objects: [],
        truncated: true,
      },
    });
    const result: any = await handleListTransports(context, { user: 'u' });
    const data = JSON.parse(text(result));
    expect(data.transports.map((t: any) => t.number)).toEqual([
      'DEVK3',
      'DEVK1',
    ]);
    expect(data.truncated).toBe(true);
    expect(dispatch.mock.calls[0][2]).toEqual({
      action: 'TRANSPORTS',
      user: 'U',
      modifiable: true,
    });
  });

  it('GetTransaction parses TSTC / TSTCP rows', async () => {
    const parameterCall = '/' + '*SM30 VIEWNAME=ZV;UPDATE=X;';
    dispatch.mockResolvedValue({
      result: {
        tstc: [{ tcode: 'ZT', pgmna: '', dypno: '0000' }],
        tstcp: [{ tcode: 'ZT', param: parameterCall }],
      },
    });
    const result: any = await handleGetTransaction(context, {
      transaction_names: ['zt', 'zmissing'],
    });
    expect(JSON.parse(text(result)).transactions).toEqual([
      expect.objectContaining({
        tcode: 'ZT',
        kind: 'parameter',
        target_tcode: 'SM30',
      }),
      { tcode: 'ZMISSING', found: false },
    ]);
  });
});
