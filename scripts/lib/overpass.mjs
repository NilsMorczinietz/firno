// Polite Overpass client for the data scripts (fetch-*.mjs).
//
// The public Overpass servers are run by volunteers. In 12/2026 overpass-api.de banned this project's IP permanently –
// most likely because the scripts used to retry failing queries for hours. Rules here:
//   - overpass-api.de is not used (the ban message asks not to contact the admins),
//   - one query at a time, a pause after every query,
//   - few retries with long back-off; a server that answers "banned"/"rate limit" is dropped for the rest of the run,
//   - an incomplete answer (remark with error/timeout) is never accepted silently.
// Callers should cache answers on disk and make few, large queries instead of many small ones.

const SERVERS = ['https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const UA = { 'User-Agent': 'firno-build/1.0 (data refresh script, https://firno.de)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dropped = new Set();
const resting = new Map(); // server → time until which it is not asked (broken database, overload)
let last = 0;
/** The server itself is broken or overloaded (not the query) – another server or a later try may work, a smaller box not. */
export const serverFault = (why) => /open64|Dispatcher|osm3s_osm_base|HTTP 5\d\d|load|capacity|fetch failed/i.test(why);

/** Runs an Overpass QL query; throws after `tries` failed attempts (default 6, ~20 min in total at most). */
export async function overpass(query, { tries = 6, timeoutMs = 300_000 } = {}) {
  for (let i = 0; i < tries; i++) {
    const live = SERVERS.filter((s) => !dropped.has(s));
    if (!live.length) throw new Error('Overpass: no server left (all refused this client)');
    const ready = live.filter((s) => (resting.get(s) ?? 0) <= Date.now());
    if (!ready.length) await sleep(Math.min(...live.map((s) => resting.get(s) ?? 0)) - Date.now());
    const url = (ready.length ? ready : live)[i % (ready.length || live.length)];
    const gap = 5000 - (Date.now() - last); // at most one query every 5 s
    if (gap > 0) await sleep(gap);
    last = Date.now();
    const r = await fetch(url, { method: 'POST', headers: UA, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(timeoutMs) }).catch((e) => ({ ok: false, status: e.message }));
    let why = `HTTP ${r.status}`;
    if (r.ok) {
      const txt = await r.text();
      if (txt.trimStart().startsWith('{')) {
        const j = JSON.parse(txt);
        if (j.error) why = String(j.error).slice(0, 160);
        else if (!j.remark || !/error|timed out|out of memory/i.test(j.remark)) { last = Date.now(); return j; }
        else why = j.remark.slice(0, 160);
      } else {
        const plain = txt.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
        why = (/<remark>([^<]*)/.exec(txt)?.[1] ?? /Error\s*:?\s*(.{0,160})/.exec(plain)?.[1] ?? plain.slice(0, 160)).trim();
      }
    }
    if (r.status === 429 || /banned|rate.?limit|too many requests/i.test(why)) {
      dropped.add(url);
      console.log(`  ${new URL(url).host}: ${why} – not asking this server again in this run`);
      continue;
    }
    if (serverFault(why)) resting.set(url, Date.now() + 10 * 60_000);
    if (i + 1 >= tries) throw new Error(`Overpass → ${why}`);
    const wait = Math.min(300_000, 30_000 * 2 ** i);
    console.log(`  ${new URL(url).host}: ${why} – retry in ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
  throw new Error('Overpass: gave up');
}
