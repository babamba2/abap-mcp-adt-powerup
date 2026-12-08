/**
 * Unit tests for GetIconImages (lib/iconImages): name validation, fixed URL paths, GIF / size checks,
 * 404 -> missing, 401 -> error without leaking. The HTTP fetcher is mocked; nothing touches SAP.
 */

import {
  checkGif,
  fetchIconImages,
  ICON_BASE_PATHS,
  type IconFetcher,
  MAX_ICON_BYTES,
  normalizeIconName,
} from '../../lib/iconImages';

const GIF = Buffer.concat([
  Buffer.from('GIF89a', 'latin1'),
  Buffer.from([0x10, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00]),
]);

describe('normalizeIconName', () => {
  it('accepts file names and INTERNAL codes', () => {
    expect(normalizeIconName('s_b_okay')).toBe('s_b_okay');
    expect(normalizeIconName('@B_OKAY@')).toBe('s_b_okay');
    expect(normalizeIconName('  F_SAVE ')).toBe('s_f_save');
  });
  it.each([
    '../etc/passwd',
    '..%2f',
    '%2e%2e',
    's_b_okay/../x',
    'http://evil.example/s_b_okay',
    '//evil/s_x',
    's_b_okay.gif',
    's_b_okay.gif?x=1',
    's_b_okay\r\nHost: evil',
    's_b_okäy',
    'K_x',
    '@@',
    '@',
    '',
    '   ',
    's_' + 'a'.repeat(29),
    '@0V@@',
  ])('rejects %j', (raw) => {
    expect(normalizeIconName(raw)).toBeNull();
  });
  it('rejects non-strings', () => {
    expect(normalizeIconName(undefined)).toBeNull();
    expect(normalizeIconName(5)).toBeNull();
    expect(normalizeIconName({})).toBeNull();
  });
});

describe('checkGif', () => {
  it('passes a GIF and rejects other bodies', () => {
    expect(checkGif(GIF)).toBeNull();
    expect(checkGif(Buffer.from('<html>login</html>'))).toBe('not a GIF');
    expect(checkGif(Buffer.alloc(MAX_ICON_BYTES + 1, 1))).toBe(
      'image too large',
    );
  });
});

describe('fetchIconImages', () => {
  it('builds URLs only from validated names under the fixed base path', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({ kind: 'ok', bytes: GIF }),
    );
    const r = await fetchIconImages(['s_b_okay', '@B_CANC@'], fetcher);
    expect(r.success).toBe(true);
    expect(r.images.map((i) => i.name)).toEqual(['s_b_canc', 's_b_okay']);
    expect(r.images[0].mime).toBe('image/gif');
    expect(Buffer.from(r.images[0].base64, 'base64').equals(GIF)).toBe(true);
    for (const [p] of fetcher.mock.calls) {
      expect(p).toMatch(/^\/sap\/public\/bc\/icons\/s_[a-z0-9_]+\.gif$/);
    }
    expect(r.base_path).toBe(ICON_BASE_PATHS[0]);
  });

  it('never fetches invalid names', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({ kind: 'ok', bytes: GIF }),
    );
    const r = await fetchIconImages(
      ['../x', '%2e%2e', 'http://a/b', 's_b_okay.gif?x', 'a\r\nb', 'ünï'],
      fetcher,
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(r.images).toEqual([]);
    expect(r.errors).toHaveLength(6);
    expect(r.success).toBe(false);
  });

  it('refuses 61 names, an empty list and a non-array', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>();
    const many = Array.from({ length: 61 }, (_, i) => `s_i${i}`);
    expect((await fetchIconImages(many, fetcher)).success).toBe(false);
    expect((await fetchIconImages([], fetcher)).success).toBe(false);
    expect((await fetchIconImages('s_b_okay', fetcher)).success).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    const sixty = Array.from({ length: 60 }, (_, i) => `s_i${i}`);
    fetcher.mockResolvedValue({ kind: 'ok', bytes: GIF });
    expect((await fetchIconImages(sixty, fetcher)).images).toHaveLength(60);
  });

  it('deduplicates names', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({ kind: 'ok', bytes: GIF }),
    );
    const r = await fetchIconImages(
      ['s_b_okay', '@B_OKAY@', 'b_okay'],
      fetcher,
    );
    expect(r.images).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('maps 404 on every path to missing', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({ kind: 'notfound' }),
    );
    const r = await fetchIconImages(['s_nope'], fetcher);
    expect(r.missing).toEqual(['s_nope']);
    expect(r.errors).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(ICON_BASE_PATHS.length);
  });

  it('falls back to the next base path and remembers it', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async (p) =>
        p.startsWith(ICON_BASE_PATHS[1])
          ? { kind: 'ok', bytes: GIF }
          : { kind: 'refused', reason: 'HTTP 403' },
    );
    const r = await fetchIconImages(['s_a', 's_b'], fetcher);
    expect(r.images).toHaveLength(2);
    expect(r.base_path).toBe(ICON_BASE_PATHS[1]);
    // second name goes straight to the remembered path
    expect(fetcher).toHaveBeenCalledTimes(2 + 1);
  });

  it('reports 401 as an error without body or credentials', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({ kind: 'refused', reason: 'HTTP 401' }),
    );
    const r = await fetchIconImages(['s_b_okay'], fetcher);
    expect(r.success).toBe(false);
    expect(r.errors).toEqual([{ name: 's_b_okay', error: 'HTTP 401' }]);
    expect(r.images).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/authorization|basic |cookie/i);
  });

  it('treats a non-GIF 200 body and an oversize body as errors', async () => {
    const html = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({
        kind: 'ok',
        bytes: Buffer.from('<html>login page</html>'),
      }),
    );
    const r1 = await fetchIconImages(['s_b_okay'], html);
    expect(r1.images).toEqual([]);
    expect(r1.errors[0].error).toBe('not a GIF');
    const big = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({
        kind: 'ok',
        bytes: Buffer.concat([GIF, Buffer.alloc(MAX_ICON_BYTES)]),
      }),
    );
    const r2 = await fetchIconImages(['s_b_okay'], big);
    expect(r2.images).toEqual([]);
    expect(r2.errors[0].error).toBe('image too large');
  });

  it('stops on a transport error for that name', async () => {
    const fetcher = jest.fn<ReturnType<IconFetcher>, Parameters<IconFetcher>>(
      async () => ({ kind: 'error', reason: 'request failed (ECONNRESET)' }),
    );
    const r = await fetchIconImages(['s_b_okay'], fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r.errors[0].error).toContain('ECONNRESET');
  });
});
