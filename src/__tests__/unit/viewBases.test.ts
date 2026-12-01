import { viewBaseTables } from '../../lib/policy/viewBases';

describe('viewBaseTables', () => {
  it('adds the base tables of views, asks each name once per connection', async () => {
    const run = jest.fn(async (_sql: string) => [
      { VIEWNAME: 'ZV_A', TABNAME: 'KNA1' },
      { VIEWNAME: 'ZV_A', TABNAME: 'ZT1' },
    ]);
    const connection = {};
    expect(await viewBaseTables(connection, ['zv_a', 'ZT9'], run)).toEqual([
      'KNA1',
      'ZT1',
    ]);
    expect(await viewBaseTables(connection, ['ZV_A'], run)).toEqual([
      'KNA1',
      'ZT1',
    ]);
    // the names, then the tables found under them; the second call asked nothing
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0][0]).toContain("VIEWNAME IN ('ZV_A', 'ZT9')");
    expect(run.mock.calls[1][0]).toContain("VIEWNAME IN ('KNA1', 'ZT1')");
  });

  it('follows views built on views, each once, and refuses an endless chain', async () => {
    const of: Record<string, string[]> = {
      ZV_TOP: ['ZV_MID', 'ZT1'],
      ZV_MID: ['PA0008', 'ZV_TOP'],
    };
    const run = async (sql: string) =>
      Object.entries(of)
        .filter(([v]) => sql.includes(`'${v}'`))
        .flatMap(([v, ts]) => ts.map((t) => ({ VIEWNAME: v, TABNAME: t })));
    expect(await viewBaseTables({}, ['ZV_TOP'], run)).toEqual([
      'ZV_MID',
      'ZT1',
      'PA0008',
    ]);
    let n = 0;
    const endless = async () => [{ VIEWNAME: `ZV${n}`, TABNAME: `ZV${++n}` }];
    await expect(viewBaseTables({}, ['ZV0'], endless)).rejects.toThrow(
      'nested more than',
    );
  });

  it('leaves odd names out of the statement and passes a failed read on', async () => {
    const run = jest.fn(async (_sql: string): Promise<never> => {
      throw new Error('no DD26S');
    });
    expect(await viewBaseTables({}, ["X' OR '1"], run)).toEqual([]);
    expect(run).not.toHaveBeenCalled();
    await expect(viewBaseTables({}, ['ZV_A'], run)).rejects.toThrow('no DD26S');
  });
});
