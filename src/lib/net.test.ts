import { describe, it, expect, vi, afterEach } from 'vitest';
import { getJSON, NetError } from './net';

afterEach(() => vi.unstubAllGlobals());

describe('rate limits', () => {
  it('pauses a host after a 429 and explains when it works again', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: true, reason: 'Minutely API request limit exceeded. Please try again in one minute.' }), { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    const err = await getJSON('https://limited.example/a', { source: 'Wetterdienst' }).catch((e: NetError) => e) as NetError;
    expect(err).toBeInstanceOf(NetError);
    expect(err.status).toBe(429);
    expect(err.message).toContain('in einer Minute');
    // further requests to the same host are not sent during the pause
    const again = await getJSON('https://limited.example/b', { source: 'Wetterdienst' }).catch((e: NetError) => e) as NetError;
    expect(again.status).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('daily limit names the reset time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ reason: 'Daily API request limit exceeded. Please try again tomorrow.' }), { status: 429 })));
    const err = await getJSON('https://daily.example/x', { source: 'Wetterdienst' }).catch((e: NetError) => e) as NetError;
    expect(err.message).toMatch(/Tageslimit.*ab \d\d:\d\d Uhr/);
  });
});

describe('request sharing', () => {
  it('identical requests in flight are sent once', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: 1 })));
    vi.stubGlobal('fetch', fetch);
    const [a, b] = await Promise.all([getJSON('https://share.example/q', { ttl: 1000 }), getJSON('https://share.example/q', { ttl: 1000 })]);
    expect(a).toEqual({ ok: 1 }); expect(b).toEqual({ ok: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a caller with a signal joins a running prefetch; its abort does not cancel it', async () => {
    let release!: () => void;
    const fetch = vi.fn(() => new Promise<Response>((r) => { release = () => r(new Response(JSON.stringify({ ok: 2 }))); }));
    vi.stubGlobal('fetch', fetch);
    const pre = getJSON('https://share.example/sig', { ttl: 1000 });
    const ctrl = new AbortController();
    const joined = getJSON('https://share.example/sig', { ttl: 1000, signal: ctrl.signal });
    const other = new AbortController();
    const aborted = getJSON('https://share.example/sig', { ttl: 1000, signal: other.signal });
    other.abort();
    await expect(aborted).rejects.toMatchObject({ kind: 'aborted' });
    release();
    await expect(joined).resolves.toEqual({ ok: 2 });
    await expect(pre).resolves.toEqual({ ok: 2 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('relative URLs', () => {
  it('loads files of our own origin (/data/…)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }))));
    await expect(getJSON('/data/regions.geojson')).resolves.toEqual({ type: 'FeatureCollection', features: [] });
  });
});
