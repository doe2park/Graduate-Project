---
name: verify
description: Check that a change to the Campus Digital Twin V2 really works before calling it done. Use after editing code, when asked to verify or check, and at the start of a task to decide how the result will be checked.
---

# verify (Campus Digital Twin V2)

Run the checks, look at the result yourself, and report only what you saw.
The full instructions are in `AGENT_HANDOFF.md` ("검증"); this is the short form.

## 1. Line endings first

Git stores LF. On Windows a CRLF working tree makes hash and line-based tests
fail before any change. Run `git ls-files --eol <file>` on every file you
edited and write edited files back as LF.

## 2. Tests

From the repository root:

```sh
node --test tests/campus-v2.test.mjs tests/campus-map-honesty.test.cjs tests/campus-dash-link.test.cjs tests/energy-dashboard.test.cjs
```

Full suite (needs three; `tools/node_modules/` is ignored by Git):

```sh
npm ci --ignore-scripts --prefix tools
THREE_MODULE="$PWD/tools/node_modules/three/build/three.module.js" node --test tests/*.test.mjs tests/*.test.cjs
```

On a fresh LF clone the expected result is 1 failure and 18 skipped (the test
that needs `scan-assets/`). Compare with that baseline and name every other
failing test. Do not expect zero.

Where `v2.mjs` exists in the checkout, `node v2.mjs` runs the whitespace check
and the four suites above in one command.

## 3. Open the page

Serve the V2 folder as the web root and open what you changed:

- `/campus-twin/`: power panel history slider, playback badge, return to
  latest; then enter a building and switch levels.
- Building detail: `node tests/campus-detail-smoke.cjs` with `VIEWER_BASE_URL`
  set to the local server (Playwright; `BROWSER_CHANNEL=msedge` if needed).
- Grimes: `node tests/grimes-v2-smoke.cjs` (needs the public scan downloads).

Check the browser console for errors and failed requests. The public URL is the
deployed version: use it for V2 checks only after confirming the source matches.

## 4. Report

- The commands you ran and their results, failures included, with test names.
- What you could not check and why (blocked CDN or map service, no GPU, no
  phone or headset, files that exist only on the owner's machine).
- Stop only the servers you started and remove temporary files.

Do not change `main`, the `data` branch, GitHub Pages settings or the public
site while verifying.
