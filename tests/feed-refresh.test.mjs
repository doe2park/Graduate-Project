// How the campus view reads its feed (plan-models/feed-refresh.js) and what viewer.js does with a failed read. Behaviour only: a fake
// clock, a fake network and, for the timeout, a real local server that never answers. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';

const viewer = readFileSync(new URL('../plan-models/viewer.js', import.meta.url), 'utf8');
const F = await import('../plan-models/feed-refresh.js').catch(() => ({}));

function clock() {  // fake timers; run(ms) moves time and lets promises settle
  const c = { t: 1e12, jobs: new Map(), n: 0, now: () => c.t, set: (f, ms) => { c.jobs.set(++c.n, [c.t + ms, f]); return c.n; }, clear: id => c.jobs.delete(id),
    settle: async () => { for (let i = 0; i < 40; i++) await null; },
    async run(ms) {
      const end = c.t + ms;
      for (;;) {
        await c.settle();
        const next = [...c.jobs].filter(([, [at]]) => at <= end).sort((a, b) => a[1][0] - b[1][0])[0];
        if (!next) break;
        c.jobs.delete(next[0]); c.t = Math.max(c.t, next[1][0]); next[1][1]();
      }
      c.t = end;
    } };
  return c;
}

// The energy section of viewer.js as written there, with an open card of a metered building that asks for a reading at every refresh.
function energySection(answer) {
  const a = viewer.indexOf('const idleThen = '), b = viewer.indexOf('function energyAdopt() {');
  assert.ok(a > 0 && b > a);
  const c = clock(), reads = [], lens = [];
  const card = { classList: { contains: () => true }, dataset: { energy: 'davis' } };
  const en = { on: true, status: 'off', list: [], byId: new Map(), byReg: new Map(), byOsm: new Map(), feed: null, hist: null, base: null, listP: Promise.resolve(),
    E: { ENERGY_DATA_BASE: 'feed/', ageText: ms => Math.round(ms / 60000) + ' min ago', ptParts: () => ({ hhmm: '12:00' }) } };
  const page = { hidden: false };
  const fetchFake = url => { const f = url.replace(/^feed\//, '').replace(/\?.*/, ''); reads.push(f); return new Promise(res => { if (reads.length < 3000) c.set(() => res(answer(f)), 45); }); };  // 45 ms on the fake clock; the cap ends a runaway loop
  const names = ['en', '$', 'document', 'fetch', 'feedPoller', 'fetchJsonOrNull', 'energyListLoad', 'energyPanel', 'energyPins', 'energyAdopt', 'energyAnchorsPoll',
    'energyCardRefresh', 'lens', 'frames', 'siteBar', 'regById', 'setCur', 'cur', 'console', 'Date', 'window'];
  const api = {};
  const refresh = () => api.ensure();
  const nop = () => {};
  const poller = o => F.feedPoller({ ...o, hidden: () => page.hidden, now: c.now, setTimer: c.set, clearTimer: c.clear });
  const jsonOrNull = async url => { try { const r = await fetchFake(url); return r.ok ? await r.json() : null; } catch { return null; } };
  const run = new Function(...names, `let noteBuilding; ${viewer.slice(a, b)}; return { ensure: energyEnsure, load: energyLoad, note: typeof histNote === 'function' ? histNote : () => null, feed: typeof energyFeed === 'object' ? energyFeed : null };`);
  Object.assign(api, run(en, () => card, page, fetchFake, poller, jsonOrNull, async () => {}, nop, nop, nop, nop, refresh, { update: l => lens.push(l) }, (f, h) => h, null, new Map(), nop,
    { seq: 0 }, { info: nop }, { now: c.now }, {}));
  return { api, en, c, reads, lens, page };
}
const json = v => ({ ok: true, json: async () => v });
const FEED = { buildings: { davis: { name: 'Davis Hall', kw: 80 } } }, HIST = { davis: [{ ts: '2026-12-01 12:00:00', kw: 80 }] };

test('a failing feed with an open card is asked again with growing waits, not in a loop', async () => {
  const { api, c, reads } = energySection(() => ({ ok: false, status: 503 }));
  api.ensure();
  await c.run(60 * 60000);
  const perFile = reads.filter(f => f === 'campus_energy.json').length;
  assert.ok(perFile >= 5, 'it does try again: ' + perFile);
  assert.ok(perFile <= 12, 'at most a dozen reads in an hour, not ' + perFile);
});

test('a failed history refresh keeps the last good history and says from when it is', async () => {
  let historyOk = true;
  const { api, en, c, lens } = energySection(f => f === 'campus_energy.json' ? json(FEED) : f === 'campus_energy_history.json' && historyOk ? json(HIST) : { ok: false, status: 502 });
  api.load(); await c.run(1000);
  assert.deepEqual(en.hist, HIST);
  assert.equal(api.note(), null);
  historyOk = false;
  await c.run(11 * 60000);
  assert.deepEqual(en.hist, HIST, 'the good history is still there');
  assert.deepEqual(lens.at(-1), HIST, 'and the replay still has it');
  assert.match(api.note(), /History refresh failed.*12:00 PT \(\d+ min ago\)/);
});

test('history that was never read is reported as missing, not as empty', async () => {
  const { api, en, c } = energySection(f => f === 'campus_energy.json' ? json(FEED) : { ok: false, status: 502 });
  api.load(); await c.run(1000);
  assert.equal(en.status, 'loaded');
  assert.match(api.note(), /could not be read/);
});

test('waits: 30 s doubling up to the normal interval, normal interval after a good read', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 40].map(n => F.retryDelay(n) / 1000), [600, 30, 60, 120, 240, 480, 600, 600]);
});

test('a hidden tab reads nothing; on return a due read runs at once and an early one does not', async () => {
  const c = clock(), page = { hidden: false }; let reads = 0;
  const p = F.feedPoller({ load: async () => { reads++; return true; }, wanted: () => true, hidden: () => page.hidden, now: c.now, setTimer: c.set, clearTimer: c.clear });
  await p.run(); await c.run(60000);
  page.hidden = true; await c.run(3 * 3600000);
  assert.equal(reads, 1, 'nothing while hidden');
  page.hidden = false; p.arm(); await c.run(0);
  assert.equal(reads, 2, 'stale on return: read at once');
  page.hidden = true; await c.run(60000); page.hidden = false; p.arm(); await c.run(0);
  assert.equal(reads, 2, 'one minute old: not read again');
  await c.run(9 * 60000);
  assert.equal(reads, 3, 'the normal interval goes on');
});

test('nothing is read when nothing shows it, and one read runs at a time', async () => {
  const c = clock(); let wanted = false, reads = 0, done;
  const p = F.feedPoller({ load: () => { reads++; return new Promise(r => { done = r; }); }, wanted: () => wanted, hidden: () => false, now: c.now, setTimer: c.set, clearTimer: c.clear });
  p.arm(); await c.run(3600000); assert.equal(reads, 0);
  wanted = true; p.arm(); await c.run(0); p.ensure(); p.run(); assert.equal(reads, 1);
  wanted = false; done(true); await c.run(3600000); assert.equal(reads, 1);
});

test('a server that never answers, or stops in the middle of the body, does not hold up the refresh', async () => {
  const srv = http.createServer((q, r) => { if (q.url === '/half') { r.writeHead(200, { 'content-type': 'application/json' }); r.write('{"a":'); } else if (q.url === '/ok') r.end('{"a":1}'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal(await F.fetchJsonOrNull(base + '/hang', { timeoutMs: 80 }), null);
    assert.equal(await F.fetchJsonOrNull(base + '/half', { timeoutMs: 80 }), null);
    assert.deepEqual(await F.fetchJsonOrNull(base + '/ok', { timeoutMs: 5000 }), { a: 1 });
  } finally { srv.closeAllConnections(); srv.close(); }
});
