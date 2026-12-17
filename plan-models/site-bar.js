/* Shared top bar of the campus twin pages: "UC Berkeley campus twin" · tabs 3D campus | Energy dashboard | Grimes · building picker.
   One file for plan-models/index.html (3D campus viewer) and campus-energy-dashboard.html, so the bar looks and works the same on both.
   Include it as a classic script where the bar belongs, after the page's old header:
     <script src="…/site-bar.js" data-page="3d|dash" data-root="<path to the site root>" [data-list="page"]></script>
   ?bar=classic leaves each page's own old header (html.bar-classic; the pages then skip their bar code too).
   The selected building (energy id of campus_energy.json) travels with the tabs: dashboard ?b=<id>, 3D campus ?layer=energy&bldg=<id>.
   The page tells the bar what to do through SiteBar.configure({href(tab, id), onPick(id), openPicker(), beforeLeave(tab, id)}),
   SiteBar.setBuildings([{id, name}]) and SiteBar.setCurrent(id). Without a list from the page (data-list absent) the bar reads the
   building names of campus_energy.json itself, once, after the page has started. No energy number is read or shown here. */
(function () {
  var me = document.currentScript, page = me.getAttribute('data-page') || '3d', root = (me.getAttribute('data-root') || '.').replace(/\/$/, '');
  var classic = new URLSearchParams(location.search).get('bar') === 'classic', html = document.documentElement;
  var GRIMES_URL = root + '/scan-compare.html?view=overlay&capture=2026-11-29&mode=splat&floors=all&style=lens';  // Grimes walk + BIM (the Grimes entry of plan-models/buildings.json, viewerUrl)
  var FEED_URL = 'https://raw.githubusercontent.com/doe2park/Graduate-Project/data/data/campus_energy.json';
  if (classic) { html.classList.add('bar-classic'); window.SiteBar = { active: false, classic: true, page: page }; return; }
  html.classList.add('site-bar');
  var cfg = {}, list = null, names = {}, cur = null, moved = [];
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  var bar = el('nav', { class: 'sb', id: 'siteBar', 'data-page': page, 'aria-label': 'Campus twin pages' });
  var lead = el('span', { class: 'sb-lead' });
  var brand = el('a', { class: 'sb-brand', href: root + '/campus-twin/' }, 'UC Berkeley campus twin');
  var tabs = el('div', { class: 'sb-tabs' });
  var TABS = [['3d', '3D campus', '3D'], ['dash', 'Energy dashboard', 'Energy'], ['grimes', 'Grimes', 'Grimes']];
  var tabEls = {};
  TABS.forEach(function (t) {
    var a = el('a', { class: 'sb-tab', 'data-tab': t[0] });
    a.append(el('span', { class: 'sb-long' }, t[1]), el('span', { class: 'sb-short' }, t[2]));
    if (t[0] === page) a.setAttribute('aria-current', 'page');
    if (t[0] === 'grimes') a.title = 'Grimes Engineering Center: walk-through and BIM twin';
    tabEls[t[0]] = a; tabs.append(a);
  });
  var slot = el('span', { class: 'sb-slot' });
  var pick = el('label', { class: 'sb-pick' }), sel = el('select', { id: 'sbBuilding', 'aria-label': 'Building' });
  pick.append(el('span', {}, 'Building'), sel);
  var pickM = el('button', { class: 'sb-pick-m', type: 'button', 'aria-haspopup': 'dialog', 'aria-label': 'Choose a building' });
  pickM.append(el('span', {}, 'Building'));
  bar.append(lead, brand, tabs, el('span', { class: 'sb-gap' }), slot, pick, pickM);
  document.body.prepend(bar);

  function has(id) { return !!(id && list && Object.prototype.hasOwnProperty.call(names, id)); }
  function defaultHref(tab, id) {
    if (tab === '3d') return root + '/campus-twin/?layer=energy' + (id ? '&bldg=' + encodeURIComponent(id) : '');
    if (tab === 'dash') return root + '/campus-energy-dashboard.html' + (id ? '?b=' + encodeURIComponent(id) : '');
    return GRIMES_URL;
  }
  function hrefOf(tab) {
    var id = has(cur) ? cur : null, h = cfg.href ? cfg.href(tab, id) : undefined;
    return h === undefined ? defaultHref(tab, id) : h;
  }
  function refresh() {
    for (var t in tabEls) {
      var h = t === page ? null : hrefOf(t);
      if (h) tabEls[t].href = h; else tabEls[t].removeAttribute('href');
    }
  }
  for (var t in tabEls) (function (t, a) {
    ['pointerdown', 'focus', 'mouseenter', 'contextmenu'].forEach(function (ev) { a.addEventListener(ev, refresh); });
    a.addEventListener('click', function (e) {
      refresh();
      if (t === page || !a.getAttribute('href')) { e.preventDefault(); return; }
      if (cfg.beforeLeave && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.button) cfg.beforeLeave(t, has(cur) ? cur : null);
    });
  })(t, tabEls[t]);

  function fillSelect() {
    sel.replaceChildren(el('option', { value: '' }, list ? 'Choose a building' : 'Loading buildings…'));
    if (list) list.forEach(function (b) { sel.append(el('option', { value: b.id }, b.name)); });
    sel.value = has(cur) ? cur : '';
    pickM.firstChild.textContent = has(cur) ? names[cur] : 'Building';
  }
  sel.addEventListener('change', function () { if (sel.value) choose(sel.value); });
  function choose(id) {
    if (!has(id)) return;
    if (cfg.onPick) cfg.onPick(id);
    else location.assign(defaultHref('3d', id));
  }
  // phones: the page's own picker (dashboard) or a small dialog with a search field (3D)
  var dlg = null;
  function openDialog() {
    if (!dlg) {
      dlg = el('dialog', { class: 'sb-dialog', 'aria-labelledby': 'sbPickTitle' });
      var f = el('form', { method: 'dialog' }); f.append(el('h2', { id: 'sbPickTitle' }, 'Choose a building'), el('button', {}, 'Close'));
      var q = el('input', { type: 'search', autocomplete: 'off', 'aria-label': 'Find a building', placeholder: 'Find a building' });
      var box = el('div', { class: 'sb-opts' });
      dlg.append(f, q, box);
      dlg._fill = function () {
        var s = q.value.trim().toLowerCase();
        box.replaceChildren.apply(box, (list || []).filter(function (b) { return (b.name + ' ' + b.id).toLowerCase().indexOf(s) >= 0; }).map(function (b) {
          var x = el('button', { type: 'button', 'aria-pressed': String(b.id === cur) }, b.name);
          x.addEventListener('click', function () { dlg.close(); choose(b.id); });
          return x;
        }));
        if (!list) box.append(el('p', {}, 'Loading buildings…'));
      };
      q.addEventListener('input', dlg._fill);
      dlg._q = q;
      document.body.append(dlg);
    }
    dlg._q.value = ''; dlg._fill(); dlg.showModal(); dlg._q.focus();
  }
  pickM.addEventListener('click', function () { if (cfg.openPicker) cfg.openPicker(); else openDialog(); });

  function loadList() {
    if (list) return;
    fetch(FEED_URL + '?t=' + Date.now()).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!list && j && j.buildings) api.setBuildings(Object.keys(j.buildings).map(function (id) { return { id: id, name: j.buildings[id] && j.buildings[id].name || id }; }));
    }).catch(function () {});
  }
  if (me.getAttribute('data-list') !== 'page') setTimeout(loadList, 1500);

  var api = window.SiteBar = {
    active: true, classic: false, page: page,
    configure: function (o) { for (var k in o) cfg[k] = o[k]; refresh(); },
    setBuildings: function (items) {
      var next = items.filter(function (b) { return b && b.id; }).map(function (b) { return { id: String(b.id), name: String(b.name || b.id) }; })
        .sort(function (a, b) { return a.name.localeCompare(b.name); });
      var key = next.map(function (b) { return b.id + '\u0001' + b.name; }).join('\u0002');
      if (list && key === api._key) return;
      api._key = key; list = next; names = {};
      list.forEach(function (b) { names[b.id] = b.name; });
      fillSelect(); refresh();
      if (dlg && dlg.open) dlg._fill();
    },
    setCurrent: function (id) {
      id = id || null;
      if (id === cur) return;
      cur = id;
      sel.value = has(cur) ? cur : '';
      pickM.firstChild.textContent = has(cur) ? names[cur] : 'Building';
      refresh();
    },
    get current() { return cur; },
    has: has,
    // 3D viewer: campus view = one bar row; the old bar's panel button and provenance chip move into this bar (and back for a plan building)
    setCampus: function (on) {
      html.classList.toggle('sb-campus', !!on);
      if (on && !moved.length) ['panelToggle', 'statusChip'].forEach(function (id, i) {
        var e = document.getElementById(id);
        if (!e) return;
        moved.push([e, e.parentNode, e.nextSibling]);
        (i ? slot : lead).append(e);
      });
      else if (!on && moved.length) { moved.forEach(function (m) { m[1].insertBefore(m[0], m[2]); }); moved = []; }
    }
  };
  fillSelect(); refresh();
  if (page === '3d') api.setCampus(new URLSearchParams(location.search).get('view') === 'campus');
})();
