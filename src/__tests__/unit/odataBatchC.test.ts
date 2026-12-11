/**
 * SAP_SOURCE_BACKEND=odata: save / activate / guarded writes. The dispatcher
 * is mocked; a local server records anything that would reach SAP over HTTP.
 */

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAbapConnection } from '@babamba2/mcp-abap-connection';
import { handleActivateObjects } from '../../handlers/common/high/handleActivateObjects';
import { handleUpdateFunctionModule } from '../../handlers/function/high/handleUpdateFunctionModule';
import { handleCreateGuiStatus } from '../../handlers/gui_status/high/handleCreateGuiStatus';
import { handleDeleteGuiStatus } from '../../handlers/gui_status/high/handleDeleteGuiStatus';
import { handleUpdateInclude } from '../../handlers/include/high/handleUpdateInclude';
import { handleUpdateProgram } from '../../handlers/program/high/handleUpdateProgram';
import { handleCreateScreen } from '../../handlers/screen/high/handleCreateScreen';
import { handleDeleteScreen } from '../../handlers/screen/high/handleDeleteScreen';
import { handleGetInactiveObjects } from '../../handlers/system/readonly/handleGetInactiveObjects';
import { handleUpdateTextElement } from '../../handlers/text_element/high/handleUpdateTextElement';
import { handleWriteTextElementsBulk } from '../../handlers/text_element/high/handleWriteTextElementsBulk';
import { runSyntaxCheck } from '../../lib/preCheckBeforeActivation';
import { callDispatch, callTextpool } from '../../lib/rfcBackend';
import { resolveSourcePatchesArg } from '../../lib/sourcePatchInput';
import { hashSource } from '../../lib/sourceWrite';

jest.mock('../../lib/rfcBackend', () => ({
  callDispatch: jest.fn(),
  callTextpool: jest.fn(),
}));

const dispatch = callDispatch as jest.Mock;
const textpool = callTextpool as jest.Mock;
const requests: string[] = [];
let server: http.Server;
let url: string;
const savedEnv = process.env;

/** Params of the SOURCE/WRITE calls, in order. */
let writes: any[] = [];
let answers: Record<string, any> = {};
let screens: string[] = [];
const source = 'REPORT zp.\nWRITE 1.';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(req.url ?? '');
    res.end('');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  process.env = savedEnv;
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  process.env = { ...savedEnv, SAP_SOURCE_BACKEND: 'odata' };
  requests.length = 0;
  writes = [];
  answers = {};
  screens = [];
  dispatch.mockReset();
  textpool.mockReset();
  dispatch.mockImplementation(async (_c, action, p) => {
    if (action !== 'SOURCE') return { result: answers[action] ?? {} };
    if (p.action === 'READ') {
      return {
        result: {
          name: p.name,
          type: p.type,
          version: 'A',
          function_group: 'ZFG',
          source,
        },
      };
    }
    if (p.action === 'SCREENS') return { result: { screens } };
    writes.push(p);
    const a = answers[p.op] ?? {};
    return {
      result: {
        subrc: a.subrc ?? 0,
        message: a.message ?? '',
        result: JSON.stringify({ hash: 'H1', saved: true, ...a.result }),
      },
    };
  });
});

function context() {
  const connection = createAbapConnection({
    url,
    authType: 'basic',
    username: 'U',
    password: 'P',
    client: '100',
  });
  return { connection, logger: undefined } as any;
}

const body = (r: any) => r.content[0].text as string;
const ops = () => writes.map((w) => w.op);

afterEach(() => {
  expect(requests).toEqual([]);
});

describe('hashSource', () => {
  it('ignores line ends, trailing blanks and trailing empty lines', () => {
    expect(hashSource('a  \r\nb\t\r\n\r\n')).toBe(hashSource('a\nb'));
    expect(hashSource(' a')).not.toBe(hashSource('a'));
  });
});

describe('save', () => {
  it('UpdateProgram saves with the base hash, then activates', async () => {
    const r: any = await handleUpdateProgram(context(), {
      program_name: 'zp',
      source_code: 'REPORT zp.\r\nWRITE 2.',
      transport_request: 'K1',
      activate: true,
    });
    expect(r.isError).toBeFalsy();
    expect(ops()).toEqual(['SAVE', 'ACTIVATE']);
    expect(writes[0]).toMatchObject({
      type: 'PROG',
      name: 'ZP',
      source: 'REPORT zp.\nWRITE 2.',
      base_hash: hashSource(source),
      transport: 'K1',
    });
    expect(JSON.parse(body(r))).toMatchObject({ activated: true });
  });

  it('reports a saved but not activated source', async () => {
    answers.ACTIVATE = { subrc: 8, message: 'Activation failed' };
    const r: any = await handleUpdateInclude(context(), {
      include_name: 'zinc',
      source_code: 'x',
      activate: true,
    });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatch(/IS saved as inactive version.*unchanged/);
  });

  it('passes the SAP refusal on and does not activate', async () => {
    answers.SAVE = {
      subrc: 8,
      message: 'locked by X. Nothing changed',
      result: { saved: false },
    };
    const r: any = await handleUpdateProgram(context(), {
      program_name: 'zp',
      source_code: 'x',
      activate: true,
    });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatch(/locked by X/);
    expect(ops()).toEqual(['SAVE']);
  });

  it('refuses a function module of another group before writing', async () => {
    const r: any = await handleUpdateFunctionModule(context(), {
      function_group_name: 'ZOTHER',
      function_module_name: 'Z_FM',
      source_code: 'FUNCTION z_fm.\nENDFUNCTION.',
    });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatch(/belongs to group ZFG/);
    expect(writes).toEqual([]);
  });

  it('source_patches keeps the hash of the text it patched', async () => {
    const r = await resolveSourcePatchesArg(
      'UpdateProgram',
      { properties: { source_code: {} } },
      {
        program_name: 'zp',
        source_patches: [{ old_string: 'WRITE 1.', new_string: 'WRITE 2.' }],
      },
      context(),
    );
    expect(r.args.source_code).toBe('REPORT zp.\r\nWRITE 2.');
    expect(r.args.base_sha256).toBe(hashSource(source));
  });
});

describe('activation and inactive list', () => {
  it('ActivateObjects sends one activation', async () => {
    const r: any = await handleActivateObjects(context(), {
      objects: [
        { name: 'zp', type: 'PROG/P' },
        { name: 'zinc', type: 'PROG/I' },
        { name: 'z_fm', type: 'FUGR/FF' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(writes).toHaveLength(1);
    expect(writes[0].objects).toEqual([
      { type: 'PROG', name: 'ZP' },
      { type: 'INCL', name: 'ZINC' },
      { type: 'FUNC', name: 'Z_FM' },
    ]);
  });

  it('ActivateObjects refuses other types without activating', async () => {
    const r: any = await handleActivateObjects(context(), {
      objects: [{ name: 'zcl', type: 'CLAS/OC' }],
    });
    expect(r.isError).toBe(true);
    expect(writes).toEqual([]);
  });

  it('GetInactiveObjects lists them', async () => {
    answers.INACTIVE = {
      result: { objects: [{ type: 'PROG/I', name: 'ZINC' }] },
    };
    const r: any = await handleGetInactiveObjects(context(), {});
    expect(JSON.parse(body(r))).toMatchObject({
      count: 1,
      objects: [{ type: 'PROG/I', name: 'ZINC' }],
    });
  });

  it('syntax check: programs compiled, includes left to activation', async () => {
    answers.CHECK = {
      result: { errors: [{ type: 'E', text: 'bad', line: 2 }] },
    };
    const { connection } = context();
    const prog = await runSyntaxCheck(
      { connection },
      { kind: 'program', name: 'zp', sourceCode: 'x' },
    );
    expect(prog.has_errors).toBe(true);
    const incl = await runSyntaxCheck(
      { connection },
      { kind: 'include', name: 'zinc' },
    );
    expect(incl.status).toBe('not_run');
    expect(ops()).toEqual(['CHECK']);
  });
});

describe('guarded writes (no ADT program lock)', () => {
  it('text element: snapshot first, then one guarded write', async () => {
    const order: string[] = [];
    textpool.mockImplementation(async (_c, action) => {
      order.push(`${writes.length}:${action}`);
      return { result: [{ ID: 'I', KEY: '001', ENTRY: 'a', LENGTH: 1 }] };
    });
    const r: any = await handleUpdateTextElement(context(), {
      program_name: 'zp',
      text_type: 'I',
      key: '001',
      text: 'b',
      transport_request: 'K1',
    });
    expect(r.isError).toBeFalsy();
    expect(order).toEqual(['1:READ']);
    expect(ops()).toEqual(['SNAPSHOT', 'GUARDED']);
    expect(writes[1]).toMatchObject({
      inner: 'TEXTPOOL_WRITE',
      base_hash: 'H1',
      transport: 'K1',
    });
    expect(JSON.parse(writes[1].inner_params).program).toBe('ZP');
  });

  it('GUI status and screen delete go through the guard', async () => {
    answers.CUA_FETCH = { STA: [{ CODE: 'S1' }], TIT: [], SET: [] };
    await handleDeleteGuiStatus(context(), {
      program_name: 'zp',
      status_name: 's1',
    });
    await handleDeleteScreen(context(), {
      program_name: 'zp',
      screen_number: '0100',
    });
    expect(ops()).toEqual(['SNAPSHOT', 'GUARDED', 'SNAPSHOT', 'GUARDED']);
    expect(writes[1].inner).toBe('CUA_WRITE');
    expect(writes[3]).toMatchObject({ inner: 'DYNPRO_DELETE', dynpro: '0100' });
    expect(
      dispatch.mock.calls.map((c) => c[1]).filter((a) => a.startsWith('DYN')),
    ).toEqual([]);
  });

  it('CreateScreen and CreateGuiStatus write only through the guard', async () => {
    const screen: any = await handleCreateScreen(context(), {
      program_name: 'zp',
      screen_number: '0100',
      activate: true,
    });
    const status: any = await handleCreateGuiStatus(context(), {
      program_name: 'zp',
      status_name: 's',
      activate: true,
    });
    expect([screen.isError, status.isError]).toEqual([false, false]);
    expect(writes.filter((w) => w.op === 'GUARDED')).toHaveLength(2);
    expect(
      dispatch.mock.calls
        .map((c) => c[1])
        .filter((a) => a === 'DYNPRO_INSERT' || a === 'CUA_WRITE'),
    ).toEqual([]);
  });

  it('CreateScreen does not overwrite an existing screen', async () => {
    screens = ['0100'];
    const result: any = await handleCreateScreen(context(), {
      program_name: 'zp',
      screen_number: '100',
    });
    expect(result.isError).toBe(true);
    expect(ops()).toEqual(['SNAPSHOT']);
  });

  it('bulk text elements: one guarded write, no inactive write', async () => {
    const args = {
      program_name: 'zp',
      text_elements: [{ type: 'I', key: '001', text: 'a' }],
      transport_request: 'K1',
    };
    const done: any = await handleWriteTextElementsBulk(context(), args);
    expect(done.isError).toBeFalsy();
    expect(writes.map((w) => w.op)).toEqual(['SNAPSHOT', 'GUARDED']);
    expect(textpool).not.toHaveBeenCalled();

    writes = [];
    const refused: any = await handleWriteTextElementsBulk(context(), {
      ...args,
      activate: false,
    });
    expect(refused.isError).toBe(true);
    expect(writes).toEqual([]);
  });
});
