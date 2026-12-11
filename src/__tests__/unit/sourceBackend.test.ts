/**
 * SAP_SOURCE_BACKEND. A local HTTP server stands for SAP and records every
 * request a real connection sends.
 */

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAbapConnection } from '@babamba2/mcp-abap-connection';
import { handleGetFunctionGroup } from '../../handlers/function_group/high/handleGetFunctionGroup';
import { handleGetFunctionModule } from '../../handlers/function_module/high/handleGetFunctionModule';
import { handleGetInclude } from '../../handlers/include/readonly/handleGetInclude';
import { handleGetIncludesList } from '../../handlers/include/readonly/handleGetIncludesList';
import { handleGetProgram } from '../../handlers/program/high/handleGetProgram';
import { handleGetProgFullCode } from '../../handlers/program/readonly/handleGetProgFullCode';
import { handleReadProgram } from '../../handlers/program/readonly/handleReadProgram';
import { handleSearchObject } from '../../handlers/search/readonly/handleSearchObject';
import { getSourceBackend } from '../../lib/adtBlock';
import { applyProfile } from '../../lib/profile';
import { callDispatch } from '../../lib/rfcBackend';
import { functionGroupProgram } from '../../lib/sourceBackend';
import {
  resetSystemContextCache,
  resolveSystemContext,
} from '../../lib/systemContext';
import { makeAdtRequestWithTimeout } from '../../lib/utils';

jest.mock('../../lib/rfcBackend', () => ({ callDispatch: jest.fn() }));

const dispatch = callDispatch as jest.Mock;
const requests: string[] = [];
let status = 200;
let server: http.Server;
let url: string;
const savedEnv = process.env;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(req.url ?? '');
    res.writeHead(status, { 'x-csrf-token': 'T' });
    res.end('REPORT zadt.');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  process.env = { ...savedEnv };
  delete process.env.SAP_SOURCE_BACKEND;
  requests.length = 0;
  status = 200;
  dispatch.mockReset();
  dispatch.mockImplementation(async (_c, _a, p) => ({
    subrc: 0,
    message: '',
    result:
      p.action === 'SEARCH'
        ? {
            results: [
              {
                name: 'ZP',
                type: 'PROG',
                package: '$TMP',
                description: 'Title',
              },
            ],
            truncated: false,
          }
        : {
            name: p.name,
            type: p.type,
            version: p.version,
            function_group: p.type === 'FUNC' ? 'ZFG' : '',
            source: 'REPORT zp.\nWRITE 1.',
          },
  }));
});

afterAll(() => {
  process.env = savedEnv;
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

const text = (r: any) => r.content[0].text as string;
const notFound = () =>
  new Error('ZMCP_ADT_DISPATCH error (action=SOURCE, subrc=4): not found');

describe('SAP_SOURCE_BACKEND value', () => {
  it("is 'adt' by default and rejects anything unknown", () => {
    expect(getSourceBackend()).toBe('adt');
    process.env.SAP_SOURCE_BACKEND = ' OData ';
    expect(getSourceBackend()).toBe('odata');
    process.env.SAP_SOURCE_BACKEND = 'rest';
    expect(() => getSourceBackend()).toThrow(/SAP_SOURCE_BACKEND must be/);
  });

  it('is cleared on a profile switch and taken from the new profile', () => {
    process.env.SAP_SOURCE_BACKEND = 'odata';
    applyProfile({ envVars: {}, tier: 'DEV' } as any);
    expect(process.env.SAP_SOURCE_BACKEND).toBeUndefined();
    applyProfile({
      envVars: { SAP_SOURCE_BACKEND: 'odata' },
      tier: 'DEV',
    } as any);
    expect(getSourceBackend()).toBe('odata');
  });
});

describe('odata mode', () => {
  beforeEach(() => {
    process.env.SAP_SOURCE_BACKEND = 'odata';
  });

  it('serves the five tools with zero ADT requests', async () => {
    const ctx = context();
    await (ctx.connection as any).connect();

    const program = await handleGetProgram(ctx, {
      program_name: 'zp',
      version: 'inactive',
    });
    expect(JSON.parse(text(program))).toMatchObject({
      program_name: 'ZP',
      version: 'inactive',
      program_data: 'REPORT zp.\r\nWRITE 1.',
      status: 200,
    });
    expect(dispatch).toHaveBeenLastCalledWith(ctx.connection, 'SOURCE', {
      action: 'READ',
      type: 'PROG',
      name: 'ZP',
      version: 'I',
    });

    const read = await handleReadProgram(ctx, { program_name: 'zp' });
    expect(JSON.parse(text(read))).toMatchObject({
      object_type: 'PROG/P',
      source_code: 'REPORT zp.\r\nWRITE 1.',
      metadata: null,
    });

    const include = await handleGetInclude(ctx, { include_name: 'zi' });
    expect(text(include)).toBe('REPORT zp.\r\nWRITE 1.');

    const fm = await handleGetFunctionModule(ctx, {
      function_module_name: 'z_fm',
      function_group_name: 'zfg',
    });
    expect(JSON.parse(text(fm)).function_module_data).toBe(
      'REPORT zp.\r\nWRITE 1.',
    );

    const search = await handleSearchObject(ctx, {
      object_name: 'z*',
      object_type: 'PROG/P',
    });
    expect(JSON.parse(text(search))).toEqual({
      results: [
        {
          name: 'ZP',
          type: 'PROG/P',
          description: 'Title',
          packageName: '$TMP',
        },
      ],
    });
    expect(dispatch).toHaveBeenLastCalledWith(ctx.connection, 'SOURCE', {
      action: 'SEARCH',
      pattern: 'Z*',
      type: 'PROG',
      max: 50,
    });

    expect(requests).toEqual([]);
  });

  it('serves full code, include list and function group without ADT', async () => {
    const sources: Record<string, string> = {
      SAPLZFG: 'INCLUDE lzfgtop.\nINCLUDE lzfguxx.',
      LZFGUXX: 'INCLUDE lzfgu01. " fm',
    };
    dispatch.mockImplementation(async (_c, _a, p) => ({
      result:
        p.action === 'GROUP'
          ? { name: p.name, description: 'Group', package: '$TMP' }
          : p.action === 'INCLUDES'
            ? { name: p.name, includes: ['LZFGTOP', 'LZFGUXX'] }
            : { type: p.type, source: sources[p.name] ?? '* x' },
    }));
    const ctx = context();

    const full = await handleGetProgFullCode(ctx, {
      name: 'zfg',
      type: 'FUGR',
    });
    expect(
      JSON.parse(text(full)).code_objects.map((o: any) => o.OBJECT_NAME),
    ).toEqual(['zfg', 'LZFGTOP', 'LZFGUXX', 'LZFGU01']);
    expect(dispatch.mock.calls[0][2]).toMatchObject({
      type: 'PROG',
      name: 'SAPLZFG',
    });

    await handleGetProgFullCode(ctx, { name: 'zp', type: 'PROG/P' });
    expect(dispatch).toHaveBeenLastCalledWith(
      ctx.connection,
      'SOURCE',
      expect.objectContaining({ type: 'PROG', name: 'ZP' }),
    );

    const list = await handleGetIncludesList(ctx, {
      object_name: 'zfg',
      object_type: 'FUGR',
    });
    expect(text(list)).toBe('LZFGTOP\nLZFGUXX');

    const group = await handleGetFunctionGroup(ctx, {
      function_group_name: 'zfg',
    });
    expect(JSON.parse(JSON.parse(text(group)).function_group_data)).toEqual({
      name: 'ZFG',
      description: 'Group',
      package: '$TMP',
    });
    expect(functionGroupProgram('/ns/zfg')).toBe('/NS/SAPLZFG');
    expect(requests).toEqual([]);
  });

  it('follows INCLUDE statements for the includes of an include', async () => {
    dispatch.mockImplementation(async (_c, _a, p) => {
      expect(p).toMatchObject({ action: 'READ', type: 'INCL' });
      if (p.name === 'ZGONE') throw notFound();
      return {
        result: {
          source: p.name === 'ZI' ? 'INCLUDE za.\nINCLUDE zgone.' : '* x',
        },
      };
    });
    const list = await handleGetIncludesList(context(), {
      object_name: 'zi',
      object_type: 'PROG/I',
    });
    expect(text(list)).toBe('ZA\nZGONE');
  });

  it.each([
    [{ SAP_RFC_BACKEND: 'soap' }, 'SAP_RFC_BACKEND=soap'],
    [{ SAP_RFC_BACKEND: 'nco' }, 'SAP_RFC_BACKEND=nco'],
    [{ SAP_CONNECTION_TYPE: 'nco' }, 'SAP_CONNECTION_TYPE=nco'],
  ])('refuses every helper call with %o', async (env, named) => {
    const real = jest.requireActual('../../lib/rfcBackend');
    Object.assign(process.env, env);
    const message = new RegExp(`SAP_SOURCE_BACKEND=odata.*${named}`);
    const ctx = context();
    for (const call of [
      () => real.getBackend(),
      () => real.callDispatch(ctx.connection, 'SOURCE', {}),
      () => real.callTextpool(ctx.connection, 'READ', { program: 'ZP' }),
      () => real.callDdicTablRead(ctx.connection, 'ZT'),
    ]) {
      expect(call).toThrow(message);
    }
    dispatch.mockImplementation(real.callDispatch);
    const r = await handleGetInclude(ctx, { include_name: 'zi' });
    expect(text(r)).toMatch(message);
    expect(requests).toEqual([]);

    // the same setting is fine outside odata source mode
    delete process.env.SAP_SOURCE_BACKEND;
    expect(() => real.getBackend()).not.toThrow();
  });

  it('falls through to the include, and reports not found', async () => {
    dispatch.mockRejectedValueOnce(notFound());
    dispatch.mockResolvedValueOnce({ result: { type: 'INCL', source: 'x' } });
    const read = await handleReadProgram(context(), { program_name: 'zi' });
    expect(JSON.parse(text(read)).object_type).toBe('PROG/I');

    dispatch.mockRejectedValue(notFound());
    const program = await handleGetProgram(context(), { program_name: 'zx' });
    expect(program.isError).toBe(true);
    expect(text(program)).toContain('Program ZX not found.');
  });

  it('refuses a function module of another group', async () => {
    const fm = await handleGetFunctionModule(context(), {
      function_module_name: 'z_fm',
      function_group_name: 'zother',
    });
    expect(fm.isError).toBe(true);
  });

  it('blocks ADT at the connection, whatever the entry point', async () => {
    const connection = context().connection as any;
    for (const path of [
      '/sap/bc/adt/discovery',
      '/sap/bc//ADT/x',
      '/sap/bc/soap/../adt/x',
      '/sap/bc/%61dt/x',
      '/sap/bc/soap/rfc',
    ]) {
      await expect(
        makeAdtRequestWithTimeout(connection, path, 'POST'),
      ).rejects.toThrow(/SAP_SOURCE_BACKEND=odata.*no automatic fallback/);
    }
    await expect(
      connection.fetchCsrfToken(`${url}/sap/bc/adt/discovery`, 0, 0),
    ).rejects.toThrow(/blocked/);
    await expect(
      connection.getAxiosInstance()({ url: `${url}/sap/bc/adt/x` }),
    ).rejects.toThrow(/blocked/);
    expect(requests).toEqual([]);
  });

  it('lets other SAP paths through without an ADT CSRF fetch', async () => {
    await makeAdtRequestWithTimeout(
      context().connection,
      '/sap/opu/odata/sap/ZMCP_ADT_SRV/',
      'POST',
      'default',
      '<x/>',
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('/sap/opu/odata/sap/ZMCP_ADT_SRV/');
  });

  it('skips the system information call', async () => {
    delete process.env.SAP_MASTER_SYSTEM;
    delete process.env.SAP_RESPONSIBLE;
    delete process.env.SAP_USERNAME;
    resetSystemContextCache();
    await resolveSystemContext(context().connection);
    expect(requests).toEqual([]);
  });

  it('does not change backend after a 403', async () => {
    dispatch.mockRejectedValue(new Error('HTTP 403'));
    const r = await handleGetInclude(context(), { include_name: 'zi' });
    expect(r.isError).toBe(true);
    expect(process.env.SAP_SOURCE_BACKEND).toBe('odata');
    expect(requests).toEqual([]);
  });
});

describe('default (unset)', () => {
  it('reads through ADT and never calls the dispatcher', async () => {
    const r = await handleGetInclude(context(), { include_name: 'zi' });
    expect(text(r)).toBe('REPORT zadt.');
    expect(requests).toEqual(['/sap/bc/adt/programs/includes/zi/source/main']);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('does not switch to the dispatcher on 401/403', async () => {
    for (const code of [401, 403]) {
      status = code;
      const r = await handleGetInclude(context(), { include_name: 'zi' });
      expect(r.isError).toBe(true);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });
});
