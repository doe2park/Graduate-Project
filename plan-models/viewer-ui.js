// Small page helpers of viewer.js without three.js, unit-tested with a miniature DOM (tests/viewer-ui.test.mjs).

// ---- updating a drawn card or list in place --------------------------------------------------------------------
// The energy card is redrawn every minute and every 750 ms in replay. Replacing its nodes closed "About this model", dropped the keyboard
// focus and lost clicks that were in progress, so the new content is written into the nodes that are already there. Nodes with an identity
// (data-key), and links and buttons with another label, are not reused: their click handlers belong to what they showed.
const identity = e => e.nodeType !== 1 ? '' : e.getAttribute('data-key') || (/^(A|BUTTON)$/i.test(e.nodeName) ? e.className + '|' + e.textContent : '');
function morph(from, to) {
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName || identity(from) !== identity(to)) { from.replaceWith(to); return; }
  if (from.nodeType !== 1) { if (from.data !== to.data) from.data = to.data; return; }
  const keep = n => n === 'open' && from.nodeName === 'DETAILS';  // folded or not is the reader's choice
  for (const { name } of [...from.attributes]) if (!keep(name) && !to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (!keep(name) && from.getAttribute(name) !== value) from.setAttribute(name, value);
  morphChildren(from, [...to.childNodes]);
}
function morphChildren(box, next) {
  const now = [...box.childNodes];
  next.forEach((n, i) => { if (now[i]) morph(now[i], n); else box.append(n); });
  for (const n of now.slice(next.length)) n.remove();
}
export function updateChildren(box, next) {
  const active = document.activeElement, had = active && active !== box && box.contains(active), key = had && active.closest('[data-key]')?.getAttribute('data-key');
  morphChildren(box, next.filter(n => n != null && n !== '').map(n => typeof n === 'string' ? document.createTextNode(n) : n));
  if (!had || box.contains(document.activeElement)) return;
  const again = key && [...box.querySelectorAll('[data-key]')].find(e => e.getAttribute('data-key') === key);
  if (again) { again.focus({ preventScroll: true }); return; }
  box.tabIndex = -1; box.focus({ preventScroll: true });  // the focused control is gone: stay in the card, not at the top of the page
}

// ---- search box with a list of results --------------------------------------------------------------------------
// ARIA combobox: the focus stays in the box, Up / Down move the active result, Enter picks it, Escape empties the box.
export function searchList(input, box, { find, row, pick, empty, onEscape }) {
  let items = [], at = -1;
  const id = i => box.id + '-' + i;
  Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': box.id }).forEach(([k, v]) => input.setAttribute(k, v));
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', 'Results');
  function mark(i) {
    at = i;
    [...box.children].forEach((e, k) => { if (!items.length) return; e.classList.toggle('first', k === at); e.setAttribute('aria-selected', String(k === at)); });
    if (at < 0) input.removeAttribute('aria-activedescendant');
    else { input.setAttribute('aria-activedescendant', id(at)); box.children[at].scrollIntoView?.({ block: 'nearest' }); }
  }
  function show() {
    items = find(input.value);
    const none = items.length ? null : empty(input.value);
    box.replaceChildren(...items.map((r, i) => {
      const e = row(r);
      e.id = id(i); e.setAttribute('role', 'option');
      e.addEventListener('click', () => pick(r));
      return e;
    }));
    if (none) { const e = document.createElement('div'); e.className = 'none'; e.setAttribute('role', 'status'); e.textContent = none; box.append(e); }
    input.setAttribute('aria-expanded', String(items.length > 0));
    mark(items.length ? 0 : -1);
  }
  input.addEventListener('input', show);
  input.addEventListener('keydown', e => {
    if (e.isComposing) return;
    const n = items.length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); mark((at + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); mark((at - 1 + n) % n); }
    else if (e.key === 'Enter') {
      if (!n) show();  // the names may have arrived after the text was typed
      if (items[at]) pick(items[at]);
    }
    else if (e.key === 'Escape' && onEscape) { input.value = ''; show(); onEscape(); }
  });
  return { show };
}

// ---- what is not in the plans -------------------------------------------------------------------------------------
// The exterior builder names every class that is not in the plans "...-inferred" (sidecar meta.exterior.note), so the ending decides,
// not a list. Only the first two are known to come from photos alone; others may rest on old drawings: the element's provenance says.
const FROM_PHOTOS = ['facade-glass-inferred', 'arcade-inferred'];
export const isInferred = c => /-inferred$/.test(c || '');
export const inferredText = c => FROM_PHOTOS.includes(c) ? 'inferred from photos' : 'inferred';
export const inferredTitle = c => FROM_PHOTOS.includes(c) ? 'Position, count and size are inferred from public photos, not from the plans' : 'Not in the plans: position, count or size is inferred. The source is in each element\'s provenance.';
