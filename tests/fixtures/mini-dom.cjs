/* A miniature DOM for unit tests of page code (no browser, no dependency): elements, text, attributes, classes, bubbling events, focus
   and the simple selectors the pages use (tag, #id, .class, [attr], [attr="v"], joined; no combinators). Not a layout engine. */
class Node {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  get isConnected() { return this === this.ownerDocument.body || !!this.parentNode?.isConnected; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  remove() {
    const p = this.parentNode; if (!p) return;
    if (this.contains(this.ownerDocument.focused)) this.ownerDocument.focused = null;  // as browsers do: focus falls back to the body
    p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null;
  }
  replaceWith(...n) { const p = this.parentNode, i = p.childNodes.indexOf(this); this.remove(); p.insert(i, n); }
}
class Text extends Node {
  constructor(doc, data) { super(doc); this.nodeType = 3; this.nodeName = '#text'; this.data = String(data); }
  get textContent() { return this.data; }
}
const kebab = s => 'data-' + s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
class Element extends Node {
  constructor(doc, tag) {
    super(doc); this.nodeType = 1; this.nodeName = tag.toUpperCase(); this.attrs = new Map(); this.style = {}; this.listeners = {}; this.value = '';
    this.dataset = new Proxy({}, { get: (_, k) => this.getAttribute(kebab(k)) ?? undefined, set: (_, k, v) => (this.setAttribute(kebab(k), v), true),
      deleteProperty: (_, k) => (this.removeAttribute(kebab(k)), true), has: (_, k) => this.hasAttribute(kebab(k)) });
    const names = () => this.className.split(/\s+/).filter(Boolean), put = l => { this.className = [...new Set(l)].join(' '); };
    this.classList = { contains: c => names().includes(c), add: (...c) => put([...names(), ...c]), remove: (...c) => put(names().filter(x => !c.includes(x))),
      toggle: (c, on = !names().includes(c)) => { put(on ? [...names(), c] : names().filter(x => x !== c)); return on; } };
  }
  get tagName() { return this.nodeName; }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get className() { return this.getAttribute('class') || ''; } set className(v) { this.setAttribute('class', v); }
  get id() { return this.getAttribute('id') || ''; } set id(v) { this.setAttribute('id', v); }
  get open() { return this.hasAttribute('open'); } set open(v) { if (v) this.setAttribute('open', ''); else this.removeAttribute('open'); }
  get hidden() { return this.hasAttribute('hidden'); } set hidden(v) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(v) { this.replaceChildren(...(v === '' ? [] : [String(v)])); }
  get innerHTML() { return this.html || ''; } set innerHTML(v) { this.html = v; }  // kept as written, not parsed
  insertAdjacentHTML(_, html) { const e = this.ownerDocument.createElement('div'); e.html = html; this.append(e); }
  insert(i, list) { list.forEach((n, k) => { const e = n instanceof Node ? n : new Text(this.ownerDocument, n); e.remove(); e.parentNode = this; this.childNodes.splice(i + k, 0, e); }); }
  append(...n) { for (const e of n) this.insert(this.childNodes.length, [e]); }
  prepend(...n) { this.insert(0, n); }
  replaceChildren(...n) { for (const c of [...this.childNodes]) c.remove(); this.append(...n); }
  matches(sel) {
    return sel.split(',').some(one => {
      const parts = one.trim().match(/^[a-z][a-z0-9]*|#[\w-]+|\.[\w-]+|\[[^\]]+\]/gi) || [];
      return parts.length > 0 && parts.every(p => {
        if (p[0] === '#') return this.id === p.slice(1);
        if (p[0] === '.') return this.classList.contains(p.slice(1));
        if (p[0] === '[') { const m = p.match(/^\[([\w-]+)(?:="?([^"\]]*)"?)?\]$/); return this.hasAttribute(m[1]) && (m[2] === undefined || this.getAttribute(m[1]) === m[2]); }
        return this.nodeName === p.toUpperCase();
      });
    });
  }
  closest(sel) { for (let e = this; e; e = e.parentNode) if (e.matches?.(sel)) return e; return null; }
  querySelectorAll(sel) { return this.children.flatMap(c => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  dispatch(type, props = {}) {
    const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...props };
    for (let n = this; n && !e.stopped; n = n.parentNode) for (const f of n.listeners?.[type] || []) f(e);
    return e;
  }
  click() { return this.dispatch('click'); }
  focus() { if (this.isConnected && (/^(A|BUTTON|INPUT|SUMMARY|SELECT)$/.test(this.nodeName) || this.tabIndex != null)) this.ownerDocument.focused = this; }
  blur() { if (this.ownerDocument.focused === this) this.ownerDocument.focused = null; }
}
exports.miniDocument = () => {
  const doc = { focused: null, hidden: false, createElement: t => new Element(doc, t), createTextNode: d => new Text(doc, d),
    getElementById: id => doc.body.querySelector('#' + id), querySelector: s => doc.body.querySelector(s), querySelectorAll: s => doc.body.querySelectorAll(s),
    get activeElement() { return doc.focused || doc.body; } };
  doc.body = new Element(doc, 'body'); doc.documentElement = new Element(doc, 'html');
  return doc;
};
