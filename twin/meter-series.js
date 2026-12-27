/* twin/meter-series.js - sum of several meters over time, shared by grimes-bim-viewer.html and scan-bim.html (pure, no DOM).
   BMO writes each meter's samples a second or so apart (08:15:00 for one, 08:15:01 for another), so equal timestamps almost never
   occur. Samples are aligned by quarter-hour, the rule of plan-models/time-lens.js: one sample per meter and slot (the last one), and a
   slot counts only when every meter has a sample in it: a sum of some of the meters is never shown as the total.
   The time parser comes from twin/element-cards.js (Pacific wall time, ambiguous DST hours are unknown); load that file first. */
(function (root, factory) {
  const api = factory(() => root.ElementCards || require('./element-cards.js'));
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.MeterSeries = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function (cards) {
  const SLOT_MS = 900000, times = new Map();
  function timeOf(raw) {  // parsing Pacific wall time is slow (about 0.2 ms) and the same readings come back at every click
    if (!times.has(raw)) { if (times.size > 5000) times.clear(); times.set(raw, cards().bmoTimestamp(raw)); }
    return times.get(raw);
  }
  /* meters: [{timeseries_kw: [{t, v}]}]; returns [{t: slot start (ISO), v: sum}] in time order. */
  function alignedMeterSeries(meters) {
    if (!meters.length) return [];
    const slots = meters.map(m => {
      const bySlot = new Map();
      for (const p of (Array.isArray(m?.timeseries_kw) ? m.timeseries_kw : [])) {
        if (!Number.isFinite(p?.v)) continue;
        const at = timeOf(p.t);
        if (!Number.isFinite(at)) continue;
        const slot = Math.floor(at / SLOT_MS) * SLOT_MS, was = bySlot.get(slot);
        if (!was || was.at <= at) bySlot.set(slot, {at, v: p.v});
      }
      return bySlot;
    });
    return [...slots[0].keys()].filter(s => slots.every(m => m.has(s))).sort((a, b) => a - b)
      .map(s => ({t: new Date(s).toISOString(), v: slots.reduce((sum, m) => sum + m.get(s).v, 0)}));
  }
  return {SLOT_MS, alignedMeterSeries};
});
