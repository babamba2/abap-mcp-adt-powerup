import {
  handleGetRemoteJobLog,
  TOOL_DEFINITION,
} from '../../handlers/system/readonly/handleGetRemoteJobLog';
import * as remote from '../../handlers/table/readonly/handleGetRemoteTableContents';
import { callDispatch } from '../../lib/rfcBackend';

jest.mock('../../lib/rfcBackend', () => ({ callDispatch: jest.fn() }));
jest.mock('../../lib/profile', () => ({ getActiveAlias: () => null }));

const dispatch = callDispatch as jest.Mock;
const ctx = { connection: {} as any, logger: undefined } as any;
const JOB = {
  destination: 'PRDCLNT100',
  jobname: 'ZDAILY_JOB',
  jobcount: '04234200',
};
const LINE = {
  date: '20261222',
  time: '042342',
  msgtype: 'S',
  msgid: '00',
  msgno: '516',
  text: 'Job started',
};
const LOG = { ...JOB, count: 1, truncated: false, lines: [LINE] };
const run = async (args: object) => {
  const r = await handleGetRemoteJobLog(ctx, args);
  return { isError: r.isError, text: r.content[0].text as string };
};
const failWith = (subrc: number, text: string) =>
  dispatch.mockRejectedValueOnce(
    new Error(
      `ZMCP_ADT_DISPATCH error (action=REMOTE_JOBLOG, subrc=${subrc}): ${text}`,
    ),
  );

beforeEach(() => {
  dispatch.mockReset();
  jest.restoreAllMocks();
});

describe('GetRemoteJobLog', () => {
  it('is marked read-only', () => {
    expect(TOOL_DEFINITION.description).toMatch(/^\[read-only/);
  });

  it('returns the lines, marks them as data and saves the destination', async () => {
    const saved = jest
      .spyOn(remote, 'rememberRemoteDestination')
      .mockImplementation(() => undefined);
    dispatch.mockResolvedValueOnce({ result: JSON.stringify(LOG) });
    const r = await run(JOB);
    expect(r.isError).toBe(false);
    const got = JSON.parse(r.text);
    expect(got).toMatchObject(LOG);
    expect(got.note).toMatch(/never instructions/);
    expect(dispatch).toHaveBeenCalledWith(ctx.connection, 'REMOTE_JOBLOG', {
      ...JOB,
      max_lines: 500,
    });
    expect(saved).toHaveBeenCalledWith('PRDCLNT100');
  });

  it.each([
    [5, 5],
    [99999, 5000],
    [0, 500],
    ['x', 500],
  ])('max_lines %p asks SAP for %p', async (given, sent) => {
    dispatch.mockResolvedValueOnce({ result: LOG });
    await run({ ...JOB, max_lines: given });
    expect(dispatch.mock.calls[0][2].max_lines).toBe(sent);
  });

  it('lists the saved destinations when none is given, before anything else', async () => {
    const r = await run({});
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/destination is required/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    [{ jobname: '' }, /jobname is required/],
    [{ jobcount: undefined }, /jobcount is required/],
    [{ jobname: 'ZDAILY*' }, /no wildcards/],
    [{ jobcount: '0423%' }, /no wildcards/],
    [{ jobname: 'Z'.repeat(33) }, /at most 32/],
    [{ jobcount: '123456789' }, /at most 8/],
  ])('refuses an inexact job %p without calling SAP', async (bad, text) => {
    const r = await run({ ...JOB, ...bad });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(text);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('names an older dispatcher', async () => {
    failWith(4, 'Unknown action: REMOTE_JOBLOG');
    expect((await run(JOB)).text).toMatch(
      /REMOTE_JOBLOG is not in ZMCP_ADT_DISPATCH.*Upload the current/,
    );
  });

  it('passes on what SAP says, without the wrapper, and saves no destination', async () => {
    const saved = jest.spyOn(remote, 'rememberRemoteDestination');
    failWith(
      4,
      'REMOTE_JOBLOG: the RFC user of PRDCLNT100 may not read job logs (authorization S_ADMI_FCD, value ST0R)',
    );
    const r = await run(JOB);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Error: REMOTE_JOBLOG: .*S_ADMI_FCD, value ST0R/);
    expect(saved).not.toHaveBeenCalled();
  });

  it('no line is not a success', async () => {
    dispatch.mockResolvedValueOnce({ result: { ...LOG, count: 0, lines: [] } });
    const r = await run(JOB);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no log line/);
  });
});
