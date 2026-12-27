// When and how the campus view reads its feed files (viewer.js, energy layer). No three.js and no DOM, so the rules are unit-tested
// with a fake clock (tests/feed-refresh.test.mjs).
//  - one read at a time; a card that wants a reading (ensure) never starts one before the next read is due
//  - after a failed read the wait doubles from 30 s up to the normal interval; a read with nothing new to say waits the normal interval
//  - nothing is read while the tab is hidden; on return it is read at once if it is due
export const FEED_EVERY_MS = 600000, FEED_RETRY_MS = 30000, FEED_TIMEOUT_MS = 30000;
export const retryDelay = (failures, every = FEED_EVERY_MS) => failures < 1 ? every : Math.min(every, FEED_RETRY_MS * 2 ** Math.min(failures - 1, 20));

// JSON of a URL, or null when it cannot be read (offline, HTTP error, not JSON, or not complete within timeoutMs: headers and body).
export async function fetchJsonOrNull(url, { timeoutMs = FEED_TIMEOUT_MS, ...init } = {}) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: stop.signal });
    return r.ok ? await r.json() : null;
  } catch { return null; }
  finally { clearTimeout(t); }
}

// load(): reads the files, resolves true when every file was read. wanted(): is anything on the page showing them.
export function feedPoller({ load, wanted, hidden = () => document.hidden, now = Date.now, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = id => clearTimeout(id) }) {
  let running = null, failures = 0, nextAt = 0, timer = null;
  function arm() {
    if (timer != null) clearTimer(timer);
    timer = null;
    if (!running && wanted() && !hidden()) timer = setTimer(() => { timer = null; if (wanted() && !hidden()) run(); }, Math.max(0, nextAt - now()));
  }
  function run() {
    if (running) return running;
    if (timer != null) { clearTimer(timer); timer = null; }
    running = (async () => {
      let ok = false;
      try { ok = await load() === true; } catch (e) { console.info('feed not read:', e && e.message); }
      failures = ok ? 0 : failures + 1;
      nextAt = now() + retryDelay(failures);
      running = null;
      arm();
      return ok;
    })();
    return running;
  }
  return {
    run,                                                        // first read, or one the user asked for
    ensure() { if (!running && now() >= nextAt) run(); else arm(); },  // a card wants a reading
    arm,                                                        // the layer was switched, or the tab is visible again
    get nextAt() { return nextAt; }, get failures() { return failures; }
  };
}
