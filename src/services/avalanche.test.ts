import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

const BY_LATEST = 'https://static.de-by.lawinen-warnung.eu/bulletins/latest/DE-BY_de_CAAMLv6.json';
const regions = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { id: 'DE-BY-11', name: 'Allgäuer Alpen Nord' }, geometry: { type: 'Polygon', coordinates: [[[10, 47], [10.5, 47], [10.5, 47.5], [10, 47]]] } }] };
const bulletin = (end: string) => ({
  bulletins: [{
    regions: [{ regionID: 'DE-BY-11', name: 'Allgäuer Alpen Nord' }], dangerRatings: [{ mainValue: 'considerable', validTimePeriod: 'all_day' }],
    validTime: { startTime: new Date(Date.parse(end) - 86400_000).toISOString(), endTime: end }, publicationTime: '2026-12-11T16:26:33Z', lang: 'de',
  }],
});

/** fetch mock: the Bavarian file returns `latest`; every other bulletin URL a bulletin ending at `fallbackEnd`. */
function mockFetch(latest: object | null, fallbackEnd = '2026-12-12T16:00:00Z') {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
    if (url.includes('avalanche-regions')) return json(regions);
    if (url === BY_LATEST) return latest ? json(latest) : new Response('down', { status: 503 });
    if (url.includes('static.avalanche.report')) return json(bulletin(fallbackEnd));
    return new Response('not found', { status: 404 });
  }));
  return calls;
}

beforeEach(() => {
  vi.resetModules(); // fresh request memo per test
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T10:00:00Z')); // 11:00 in Munich → candidate days 12th, 11th
  sessionStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('loadAvalancheReport, Bavaria', () => {
  it("uses the warning service's own file when it holds a candidate day", async () => {
    const calls = mockFetch(bulletin('2026-12-12T16:00:00Z'));
    const { loadAvalancheReport } = await import('./avalanche');
    const r = await loadAvalancheReport(undefined, ['DE-BY']);
    expect(r.date).toBe('2026-12-12');
    expect(r.byRegion.get('DE-BY-11')?.maxLevel).toBe(3);
    expect(calls.some((u) => u.includes('static.avalanche.report'))).toBe(false);
  });

  it('falls back to avalanche.report when the file is stale', async () => {
    const calls = mockFetch(bulletin('2026-12-01T16:00:00Z'));
    const { loadAvalancheReport } = await import('./avalanche');
    const r = await loadAvalancheReport(undefined, ['DE-BY']);
    expect(r.date).toBe('2026-12-12');
    expect(calls).toContain('https://static.avalanche.report/eaws_bulletins/2026-12-12/2026-12-12-DE-BY.de.json');
  });

  it('falls back to avalanche.report when the file is unreachable', async () => {
    const calls = mockFetch(null);
    const { loadAvalancheReport } = await import('./avalanche');
    const r = await loadAvalancheReport(undefined, ['DE-BY']);
    expect(r.byRegion.has('DE-BY-11')).toBe(true);
    expect(calls.some((u) => u.includes('static.avalanche.report'))).toBe(true);
  });

  it('loads a past day from the avalanche.report archive', async () => {
    const calls = mockFetch(bulletin('2026-12-12T16:00:00Z'), '2026-12-05T16:00:00Z');
    const { loadAvalancheReport } = await import('./avalanche');
    const r = await loadAvalancheReport('2026-12-05', ['DE-BY']);
    expect(r.date).toBe('2026-12-05');
    expect(calls).not.toContain(BY_LATEST);
  });
});

describe('isExpired', () => {
  it('flags a bulletin only after its end of validity', async () => {
    const { isExpired } = await import('./avalanche');
    const b = { validTo: '2026-12-18T16:00:00+00:00' };
    expect(isExpired(b, Date.parse('2026-12-18T15:59:00Z'))).toBe(false);
    expect(isExpired(b, Date.parse('2026-12-18T16:01:00Z'))).toBe(true);
  });
});
