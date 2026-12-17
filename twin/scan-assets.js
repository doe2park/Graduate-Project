/* twin/scan-assets.js — where the published Grimes scan files are served (2026-12-10).
   The scan files left the main Pages site (GitHub Pages 1 GB limit) for two sibling sites on the same origin:
     scan-assets/gaussian/**, scan-assets/panoramas/**  -> https://doe2park.github.io/grimes-scan-media/**
     every other scan-assets/**                          -> https://doe2park.github.io/grimes-scans/**
   The files there are byte-identical to the repository's scan-assets/ folder (which stays on disk for local tools).
   Code, data and provenance labels keep the repository path 'scan-assets/...' as the identifier; pages pass it through
   scanAssetURL() at the moment they fetch or load it. Any other path or URL is returned unchanged.
   Browser global (window.ScanAssets, window.scanAssetURL) and CommonJS (tests). */
(function (root, factory) {
  const api = factory();
  if (root) { root.ScanAssets = api; root.scanAssetURL = api.url; }
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
'use strict';
const SITES = Object.freeze({scans: 'https://doe2park.github.io/grimes-scans/', media: 'https://doe2park.github.io/grimes-scan-media/'});
const MEDIA = /^(gaussian|panoramas)(\/|$)/;
/* ?scans=local on a loopback or private-LAN dev host keeps reading the local scan-assets/ folder (local-only zones, offline work). */
const LOCAL = (() => {
  try {
    const h = String(location.hostname).replace(/^\[|\]$/g, '');
    const dev = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost') || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h);
    return dev && new URLSearchParams(location.search).get('scans') === 'local';
  } catch { return false; }
})();
/* 'scan-assets/<rest>' (optionally './scan-assets/<rest>') -> absolute URL on the scan site that holds <rest>. */
function url(path) {
  if (typeof path !== 'string' || LOCAL) return path;
  // A local V2 checkout has no sibling Pages sites. Fetch only their published data.
  if (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) &&
      /^\/grimes-(walk|photos-1129-[abc])\/[\w.\/-]+$/.test(path) && !path.includes('..'))
    return 'https://doe2park.github.io' + path;
  const m = path.match(/^(?:\.\/)?scan-assets\/(.+)$/);
  if (!m) return path;
  return (MEDIA.test(m[1]) ? SITES.media : SITES.scans) + m[1];
}
/* True when an absolute URL points into one of the two scan sites (pages allow these besides their own origin). */
function isScanSite(href) {
  const s = String(href || '');
  return s.startsWith(SITES.scans) || s.startsWith(SITES.media);
}
/* A URL object or string a page may load scan data from: its own origin or one of the scan sites. */
function trusted(u, origin) {
  try { const x = new URL(String(u)); return x.origin === origin || isScanSite(x.href) ||
    (x.origin === 'https://doe2park.github.io' && /^\/grimes-(walk|photos-1129-[abc])\//.test(x.pathname) &&
     ['127.0.0.1','localhost'].includes(new URL(origin).hostname)); } catch { return false; }
}
return {SITES, LOCAL, url, isScanSite, trusted};
});
