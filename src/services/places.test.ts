import { describe, it, expect, vi, afterEach } from 'vitest';
import { searchPlaces } from './places';

const near = { lat: 47.7, lon: 12 };
const photonBody = { features: [{ geometry: { coordinates: [12.01, 47.7] }, properties: { name: 'Wendelstein', osm_type: 'N', osm_id: 1, osm_value: 'peak', ele: '1838', state: 'Bayern', countrycode: 'DE' } }] };
const nominatimBody = [{ osm_type: 'node', osm_id: 2, lat: '47.70', lon: '12.01', type: 'peak', name: 'Wendelstein', display_name: 'Wendelstein, Bayern', address: { state: 'Bayern', country_code: 'de' }, extratags: { ele: '1838' } }];

/** fetch mock: Photon answers after `photonMs` (never if Infinity), Nominatim at once. */
function mockFetch(photonMs: number) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push(new URL(url).host);
    const body = url.includes('photon') ? photonBody : nominatimBody;
    const ms = url.includes('photon') ? photonMs : 0;
    return new Promise((res, rej) => {
      init?.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
      if (Number.isFinite(ms)) setTimeout(() => res(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })), ms);
    });
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('searchPlaces', () => {
  it('uses Photon when it answers quickly – Nominatim is not asked', async () => {
    const calls = mockFetch(10);
    const r = await searchPlaces('Wendelstein quick', near);
    expect(r[0]).toMatchObject({ name: 'Wendelstein', kind: 'Gipfel', detail: '1838 m · Bayern' });
    expect(calls).toEqual(['photon.komoot.io']);
  });

  it('falls back to Nominatim when Photon is slow', async () => {
    vi.useFakeTimers();
    const calls = mockFetch(Infinity);
    const p = searchPlaces('Wendelstein slow', near);
    await vi.advanceTimersByTimeAsync(3100);
    const r = await p;
    expect(calls).toEqual(['photon.komoot.io', 'nominatim.openstreetmap.org']);
    expect(r[0]).toMatchObject({ id: 'N2', name: 'Wendelstein', kind: 'Gipfel', detail: '1838 m · Bayern', extent: undefined });
  });

  it('does not ask Nominatim when the query is aborted (typing on)', async () => {
    vi.useFakeTimers();
    const calls = mockFetch(Infinity);
    const ctrl = new AbortController();
    const p = searchPlaces('Wendelst', near, ctrl.signal).catch((e) => e);
    await vi.advanceTimersByTimeAsync(500);
    ctrl.abort();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toBeTruthy();
    expect(calls).toEqual(['photon.komoot.io']);
  });
});
