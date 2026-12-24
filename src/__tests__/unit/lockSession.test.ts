/**
 * The connection stays stateful from LOCK to UNLOCK, so the PUT in between
 * reaches the ABAP session that holds the lock (issue #5).
 */
import { createAdtClient } from '../../lib/clients';
import { holdSessionWhileLocked } from '../../lib/lockSession';

const TABLE = '/sap/bc/adt/ddic/tables/ZTEST';
const LOCK_ANSWER =
  '<asx:abap xmlns:asx="http://www.sap.com/abapxml"><asx:values><DATA><LOCK_HANDLE>HANDLE</LOCK_HANDLE></DATA></asx:values></asx:abap>';

function fakeConnection(failOn?: RegExp) {
  let mode = 'stateless';
  const sent: string[] = [];
  const connection: any = {
    setSessionType: (type: string) => {
      mode = type;
    },
    getSessionMode: () => mode,
    makeAdtRequest: async ({ method, url }: any) => {
      sent.push(`${method} ${mode}`);
      if (failOn?.test(url)) throw new Error('refused');
      return { status: 200, data: LOCK_ANSWER, headers: {} };
    },
  };
  return { connection, sent };
}

const request = (method: string, url: string) =>
  ({ method, url, timeout: 1000 }) as any;

/** The calls the client library makes for one lock(). */
async function lock(connection: any, url = TABLE) {
  connection.setSessionType('stateful');
  await connection.makeAdtRequest(request('POST', `${url}?_action=LOCK`));
  connection.setSessionType('stateless');
}

describe('holdSessionWhileLocked', () => {
  it('keeps lock, check, PUT and unlock of the client library stateful', async () => {
    const { connection, sent } = fakeConnection();
    const table = createAdtClient(connection).getTable();
    const lockHandle = await table.lock({ tableName: 'ZTEST' });
    // a check that a handler sends over the connection itself
    await connection.makeAdtRequest(request('POST', '/checkruns'));
    await table.update(
      { tableName: 'ZTEST', ddlCode: 'define table ztest { }' },
      { lockHandle },
    );
    await table.unlock({ tableName: 'ZTEST' }, lockHandle);
    expect(lockHandle).toBe('HANDLE');
    expect(sent).toEqual([
      'POST stateful',
      'POST stateful',
      'PUT stateful',
      'POST stateful',
    ]);
    expect(connection.getSessionMode()).toBe('stateless');
  });

  it('waits for the last of several locks', async () => {
    const { connection } = fakeConnection();
    holdSessionWhileLocked(connection);
    await lock(connection);
    await lock(connection, '/other');
    await connection.makeAdtRequest(request('POST', '/other?_action=UNLOCK'));
    expect(connection.getSessionMode()).toBe('stateful');
    await connection.makeAdtRequest(
      request('POST', `${TABLE.toLowerCase()}?_action=UNLOCK`),
    );
    expect(connection.getSessionMode()).toBe('stateless');
  });

  it('lets go after a failed unlock and after deleting the object', async () => {
    const failing = fakeConnection(/UNLOCK/).connection;
    holdSessionWhileLocked(failing);
    await lock(failing);
    await expect(
      failing.makeAdtRequest(request('POST', `${TABLE}?_action=UNLOCK`)),
    ).rejects.toThrow('refused');
    expect(failing.getSessionMode()).toBe('stateless');

    const deleting = fakeConnection().connection;
    holdSessionWhileLocked(deleting);
    await lock(deleting);
    await deleting.makeAdtRequest(request('DELETE', TABLE));
    expect(deleting.getSessionMode()).toBe('stateless');
  });

  it('does not hold the session when the lock is refused', async () => {
    const { connection } = fakeConnection(/_action=LOCK/);
    holdSessionWhileLocked(connection);
    await expect(lock(connection)).rejects.toThrow('refused');
    connection.setSessionType('stateless');
    expect(connection.getSessionMode()).toBe('stateless');
  });

  it('changes a connection only once', () => {
    const { connection } = fakeConnection();
    holdSessionWhileLocked(connection);
    const { makeAdtRequest } = connection;
    holdSessionWhileLocked(connection);
    expect(connection.makeAdtRequest).toBe(makeAdtRequest);
  });
});
