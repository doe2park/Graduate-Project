// The campus viewer's cards, lists, labels and failure screen (plan-models/viewer.js, viewer-ui.js, index.html) in a miniature DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const { miniDocument } = createRequire(import.meta.url)('./fixtures/mini-dom.cjs');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const viewer = read('plan-models/viewer.js'), index = read('plan-models/index.html');
const registry = JSON.parse(read('plan-models/buildings.json'));
const UI = await import('../plan-models/viewer-ui.js').catch(() => ({}));
const E = await import('../plan-models/campus-energy.js');
const cut = (from, to) => { const a = viewer.indexOf(from), b = viewer.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return viewer.slice(a, b); };

// The card functions of viewer.js with their real DOM helper and the real energy wording; the 3D side is stubbed.
function cards() {
  const doc = miniDocument(), right = doc.createElement('div');
  globalThis.document = doc;
  right.id = 'right'; doc.body.append(right);
  const now = Date.now(), ts = new Date(now).toISOString();
  const en = { E, on: true, status: 'loaded', base: null, histAt: now, histError: false, list: [], byId: new Map([['davis', { id: 'davis', name: 'Davis Hall', reg: 'davis', onFeedRoster: true }], ['doe', { id: 'doe', name: 'Doe Library', berkeleyUrl: 'https://www.berkeley.edu/' }]]),
    byReg: new Map([['davis', { id: 'davis' }]]), byOsm: new Map(), hist: {}, feed: { buildings: { davis: { name: 'Davis Hall', kw: 81, timestamp: ts }, doe: { name: 'Doe Library', kw: 40, timestamp: ts } } } };
  const env = { document: doc, en, went: [], opened: [], regById: new Map(registry.buildings.map(b => [b.id, b])), registry, registryUrl: 'https://x.test/plan-models/buildings.json', bsel: { id: null }, URL, Date, Math, ...UI,
    infoOf: () => null, lm: { list: [] }, nbShells: { list: [] }, nameOf: () => null, normName: s => s, dashUrl: id => 'dash?b=' + id, dashLink: id => 'dash?b=' + id, noteDashLeave() {}, sharedParent: id => id, lens: { reset() {} },
    requestRender() {}, setCur() {}, energyEnsure() {}, noteReg() {}, energyRow: id => E.energyCard(id, en.feed, en.hist, null, Date.now(), true) };
  const names = Object.keys(env), src = [cut('function h(tag, props', '\n// THREE.EdgesGeometry'), cut('function cardFacts(id)', viewer.includes('// A card that already shows') ? '// A card that already shows' : 'function showBuildingCard('),
    cut(viewer.includes('function setCard(') ? 'function setCard(' : 'function showBuildingCard(', 'function refreshCards()'), viewer.includes('function histNote(') ? cut('function histNote()', 'function energyAdopt()') : '',
    cut('function energyBlock(id)', 'let replay=null;')].join('\n');
  const api = new Function(...names, `const $ = id => document.getElementById(id); let replay = null, noteBuilding = () => {};
    const go = u => { went.push(u); }, openBuilding = id => { opened.push(id); }, clearBuilding = () => { bsel.id = null; };
    const energyBlockFor = reg => en.byReg.has(reg) ? energyBlock(en.byReg.get(reg).id) : null;
    const selectBuilding = id => { bsel.id = id; showBuildingCard(id); };
    ${src}
    return { select: selectBuilding, energy: showEnergyCard, refresh: energyCardRefresh, replay: f => { replay = f; } };`)(...Object.values(env));
  return { ...api, doc, right, en, env };
}

test('a card refresh writes the new numbers and keeps the fold, the focus and the nodes', () => {
  const c = cards();
  c.select('davis');
  const more = c.right.querySelector('details'), open = c.right.querySelector('.open-btn'), summary = c.right.querySelector('summary');
  more.open = true; summary.focus();
  c.replay({ label: '12-16 · 06:00 PT', rows: new Map([['davis', { kw: 70 }]]) }); c.refresh();
  assert.match(c.right.textContent, /12-16 · 06:00 PT.*70/);
  c.replay({ label: '12-16 · 06:15 PT', rows: new Map([['davis', { kw: 55 }]]) }); c.refresh();
  assert.match(c.right.textContent, /06:15 PT.*55/);
  assert.doesNotMatch(c.right.textContent, /06:00/);
  assert.ok(c.right.querySelector('details').open, '"About this model" stays open');
  assert.equal(c.doc.activeElement, summary, 'the focus stays');
  assert.equal(c.right.querySelector('.open-btn'), open, 'a button being pressed is the same button');
});

test('replay steps keep the focus on "Return to latest"; when it goes, the focus stays in the card', () => {
  const c = cards(), step = kw => { c.replay({ label: 't' + kw, rows: new Map([['doe', { kw }]]) }); c.refresh(); };
  c.energy('doe'); step(10);
  const back = c.right.querySelector('button.mini');
  back.focus(); step(20);
  assert.equal(c.doc.activeElement, back);
  c.replay(null); c.refresh();
  assert.ok(c.right.contains(c.doc.activeElement));
});

test('another building gets its own card: nothing of the first one is reused', () => {
  const c = cards();
  c.select('davis'); const first = c.right.querySelector('.open-btn'); c.right.querySelector('details').open = true;
  c.select('soda');
  assert.equal(c.right.querySelector('.bcard-name').textContent, 'Soda Hall');
  assert.notEqual(c.right.querySelector('.open-btn'), first);
  assert.equal(c.right.querySelector('details').open, false);
  c.right.querySelector('.open-btn').click();
  assert.deepEqual(c.env.opened, ['soda']);
});

test('the Grimes card names its two pages for what they open', () => {
  const c = cards();
  c.select('grimes');
  const b = c.right.querySelectorAll('.open-btn');
  assert.equal(b.length, 2);
  assert.match(b[0].textContent, /walk/i); assert.doesNotMatch(b[0].textContent, /BIM viewer/);
  b[0].click(); assert.deepEqual(c.env.opened, ['grimes']);
  assert.match(registry.buildings.find(x => x.id === 'grimes').viewerUrl, /scan-compare\.html/);
  assert.match(b[1].textContent, /element viewer/i);
  b[1].click(); assert.deepEqual(c.env.went, ['https://x.test/grimes-bim-viewer.html']);
  assert.ok(existsSync(new URL('../grimes-bim-viewer.html', import.meta.url)));
});

test('a list keeps the focus on its row when the order changes', () => {
  const doc = globalThis.document = miniDocument(), box = doc.createElement('div'); doc.body.append(box);
  const row = (id, kw) => { const b = doc.createElement('button'); b.setAttribute('data-key', id); b.textContent = id + ' ' + kw; return b; };
  UI.updateChildren(box, [row('a', 5), row('b', 3)]);
  box.children[1].focus();
  UI.updateChildren(box, [row('b', 9), row('a', 5)]);
  assert.equal(doc.activeElement.textContent, 'b 9');
});

test('search results work from the keyboard: arrows, Enter, Escape, and are announced', () => {
  const doc = globalThis.document = miniDocument(), input = doc.createElement('input'), box = doc.createElement('div'), picked = []; box.id = 'bresults';
  doc.body.append(input, box);
  let escaped = 0;
  UI.searchList(input, box, { find: q => ['Davis', 'Doe', 'Dwinelle'].filter(n => q && n.startsWith(q)), pick: r => picked.push(r), empty: q => q ? 'none' : null, onEscape: () => escaped++,
    row: r => { const e = doc.createElement('div'); e.className = 'res'; e.textContent = r; return e; } });
  const key = k => input.dispatch('keydown', { key: k });
  input.focus(); input.value = 'D'; input.dispatch('input');
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  const active = () => doc.getElementById(input.getAttribute('aria-activedescendant'));
  assert.equal(active().textContent, 'Davis');
  assert.ok(key('ArrowDown').defaultPrevented); key('ArrowDown');
  assert.equal(active().textContent, 'Dwinelle'); assert.equal(active().getAttribute('aria-selected'), 'true'); assert.ok(active().classList.contains('first'));
  key('ArrowDown'); assert.equal(active().textContent, 'Davis'); key('ArrowUp'); key('ArrowUp');
  key('Enter'); assert.deepEqual(picked, ['Doe']);
  box.children[0].click(); assert.deepEqual(picked, ['Doe', 'Davis']);
  key('Escape'); assert.equal(input.value, ''); assert.equal(box.children.length, 0); assert.equal(escaped, 1); assert.equal(input.getAttribute('aria-activedescendant'), null);
  input.value = 'Z'; input.dispatch('input'); assert.equal(box.textContent, 'none'); key('ArrowDown'); key('Enter'); assert.equal(picked.length, 2);
});

test('both searches of the page use the keyboard list, and campus rows hold real buttons', () => {
  const doc = globalThis.document = miniDocument(), list = doc.createElement('div'), note = doc.createElement('div'); list.id = 'campusList'; note.id = 'campusNoteText'; doc.body.append(list, note);
  const picked = [];
  const env = { document: doc, campusMode: true, registry, infoOf: () => null, nbShells: { list: [] }, entry: { id: 'davis' }, bsel: { id: null }, innerWidth: 1280, selectBuilding: id => picked.push(id), openBuilding: id => picked.push('open ' + id), ...UI };
  new Function(...Object.keys(env), `const $ = id => document.getElementById(id); ${cut('function h(tag, props', '\n// THREE.EdgesGeometry')} ${cut('function renderCampusList()', '// ---- switching pages')} renderCampusList();`)(...Object.values(env));
  const rows = list.querySelectorAll('.campus-row');
  assert.equal(rows.length, registry.buildings.length);
  for (const r of rows) {
    const name = r.querySelector('.cr-name'); assert.equal(name.nodeName, 'BUTTON');
    picked.length = 0; name.click(); assert.deepEqual(picked, [r.dataset.id]);
    picked.length = 0; r.querySelector('.mini').click(); assert.deepEqual(picked, ['open ' + r.dataset.id]);
  }
  assert.equal(viewer.match(/searchList\(\$\('b?q'\)/g)?.length, 2);
});

test('every published class that ends in -inferred is tagged as inferred', () => {
  const classes = new Set();
  for (const d of readdirSync(new URL('../plan-models/', import.meta.url))) {
    const f = new URL(`../plan-models/${d}/${d}-plan-model.elements.json`, import.meta.url);
    if (existsSync(f)) for (const m of readFileSync(f, 'utf8').matchAll(/"class":\s*"([^"]+)"/g)) classes.add(m[1]);
  }
  const doc = globalThis.document = miniDocument(), tagOf = c => {
    const parent = doc.createElement('div');
    const env = { document: doc, classOn: new Map(), classBoxes: new Map(), classCount: new Map([[c, 1]]), applyVisibility() {}, ...UI };
    new Function(...Object.keys(env), 'c', 'parent', `${cut('function h(tag, props', '\n// THREE.EdgesGeometry')} ${cut('const CLASS_LABEL = {', '\nconst INTERIOR_ORDER')} ${viewer.match(/^const INFERRED = .*$/m)?.[0] || ''} ${cut('function classRow(c, parent) {', '\nfor (const c of interiorClasses)')} classRow(c, parent);`)(...Object.values(env), c, parent);
    return parent.querySelector('.tag')?.textContent || null;
  };
  const inferred = [...classes].filter(c => c.endsWith('-inferred'));
  assert.ok(inferred.includes('door-exterior-inferred') && inferred.includes('site-inferred'));
  for (const c of inferred) assert.match(String(tagOf(c)), /^inferred/, c);
  assert.equal(tagOf('site-inferred'), 'inferred', 'some of these rest on old drawings, so no claim about photos');
  assert.equal(tagOf('arcade-inferred'), 'inferred from photos');
  assert.equal(tagOf('wall'), null);
});

// ---- failure screen of index.html ------------------------------------------------------------------------------
function page() {
  const doc = miniDocument(), timers = [], heard = {}; let reloads = 0;
  const box = doc.createElement('div'); box.id = 'loading';
  for (const c of ['spinner', 'msg', 'sub']) { const e = doc.createElement('div'); e.className = c; box.append(e); }
  const chip = doc.createElement('span'); chip.id = 'statusChip'; doc.body.append(box, chip);
  box.querySelector('.msg').textContent = 'Loading...';
  const win = { document: doc, location: { reload: () => reloads++ }, setTimeout: (f, ms) => timers.push([ms, f]), clearTimeout: i => { if (i) timers[i - 1] = null; }, addEventListener: (t, f) => { heard[t] = f; } };
  win.window = win;
  const script = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('__viewerStart')) || '';
  vm.runInNewContext(script, win);
  const tag = index.match(/<script type="module" src="viewer\.js"([^>]*)>/)[1].match(/onerror="([^"]+)"/)?.[1] || '';
  return { box, win, heard, text: () => box.textContent, moduleError: () => vm.runInNewContext(tag, win), after: ms => { for (const t of timers.splice(0)) if (t && t[0] <= ms) t[1](); }, reloads: () => reloads };
}
test('three.js or viewer.js not fetched: a clear message and a reload button instead of "Loading..."', () => {
  const p = page();
  p.moduleError();
  assert.match(p.text(), /could not be loaded.*cdn\.jsdelivr\.net/);
  assert.ok(p.box.classList.contains('err'));
  p.box.querySelector('button').click(); assert.equal(p.reloads(), 1);
});
test('a CDN that does not answer is reported while the page keeps waiting', () => {
  const p = page();
  p.after(20000);
  assert.match(p.text(), /Still waiting.*cdn\.jsdelivr\.net/);
  assert.ok(!p.box.classList.contains('err'));
});
test('an error while the view starts is shown; one after the view is up, or in an optional part, is not', () => {
  const a = page(); a.win.__viewerStart.started(); a.after(20000); assert.equal(a.text(), 'Loading...');
  a.heard.error({ message: 'Uncaught TypeError: x' }); assert.match(a.text(), /could not start.*TypeError/);
  const b = page(); b.win.__viewerStart.started(); b.heard.unhandledrejection({ reason: new Error('optional') }); b.box.style.display = 'none'; b.after(1e5); b.heard.error({ message: 'late' });
  assert.equal(b.text(), 'Loading...');
});

test('a level row fits the building panel: 252 px beside a scroll bar', () => {
  // What a flex row cannot shrink below, from the page's own sizes: fixed children, gaps and paddings (JetBrains Mono: 0.6 em a letter).
  const doc = globalThis.document = miniDocument(), list = doc.createElement('div'); list.id = 'floors'; doc.body.append(list);
  const env = { document: doc, floors: ['L7'], floorOn: new Map(), floorElev: new Map([['L7', 26.25]]), floorCount: new Map([['L7', 1770]]), floorRows: new Map(), soloFloor() {}, enterWalk() {}, enterPlan() {}, applyVisibility() {} };
  new Function(...Object.keys(env), `const $ = id => document.getElementById(id); ${cut('function h(tag, props', '\n// THREE.EdgesGeometry')} ${viewer.match(/^const fmtM = .*$/m)[0]} ${cut('for (const f of [...floors].reverse()) {', "\n$('allFloors')")}`)(...Object.values(env));
  const css = sel => { const m = index.split('\n').filter(l => l.startsWith(sel + '{')); return m.map(l => l.slice(sel.length)).join(' '); }, px = (s, re) => Number(s.match(re)?.[1]);
  const gap = px(css('.row.floor'), /gap:(\d+)px/) || px(css('.row'), /gap:(\d+)px/), pad = px(css('.row.floor .mini'), /padding:3px (\d+)px/) || px(css('.mini'), /padding:3px (\d+)px/);
  const width = e => {
    if (e.nodeName === 'INPUT') return 13;
    if (e.nodeName === 'BUTTON') return e.textContent.length * 6 + 2 * pad + 2;
    if (e.classList.contains('lbl')) return 28;
    const parts = e.children.length ? e.children.map(width) : [e.textContent.length * (e.classList.contains('elev') ? 6.3 : 6)];
    return Math.max(...parts);
  };
  const row = list.querySelector('.row'), total = row.children.reduce((s, e) => s + width(e), 0) + gap * (row.children.length - 1) + 6;
  assert.ok(row.children.length >= 6 && /1770 el\./.test(row.textContent));
  assert.ok(total <= 252, 'needs ' + total.toFixed(0) + ' px');
});
test('a building card asks for the feed only once it is open: a waiting retry is timed for open cards', () => {
  assert.match(viewer, /energyBlockFor = reg => \{[^\n]*queueMicrotask\(energyEnsure\); return energyBlock\(/);
});
