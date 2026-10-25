import { chunkBase64, parseOut } from '../src/pdf/bridge';

describe('pdf bridge', () => {
  it('chunkBase64 splits at 512 KiB and rejoins exactly', () => {
    const size = 512 * 1024;
    const b64 = 'A'.repeat(size * 2 + 17);
    const parts = chunkBase64(b64);
    expect(parts.map((p) => p.length)).toEqual([size, size, 17]);
    expect(parts.join('')).toBe(b64);
    expect(chunkBase64('')).toEqual(['']);
    expect(chunkBase64('abcde', 2)).toEqual(['ab', 'cd', 'e']);
  });

  it('parseOut rejects unknown types and non-JSON', () => {
    expect(parseOut('not json')).toBeNull();
    expect(parseOut('{"t":"launch","id":"a"}')).toBeNull();
    expect(parseOut('{"t":"opened","id":"a"}')).toBeNull();
    expect(parseOut('{"t":"error","id":"a","code":"boom"}')).toBeNull();
    expect(parseOut('null')).toBeNull();
    expect(parseOut('{"t":"ready"}')).toEqual({ t: 'ready' });
    expect(parseOut('{"t":"opened","id":"a","pages":2}')).toEqual({ t: 'opened', id: 'a', pages: 2 });
    expect(parseOut('{"t":"rendered","id":"a","jpegBase64":"AAAA"}')).toEqual({ t: 'rendered', id: 'a', jpegBase64: 'AAAA' });
    expect(parseOut('{"t":"error","id":"a","code":"password"}')).toEqual({ t: 'error', id: 'a', code: 'password' });
  });
});
