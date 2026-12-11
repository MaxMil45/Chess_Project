# Plan: Deploy KnightForge to Vercel

> **For the implementing agent (Sonnet):** do the phases in order. Each phase lists exact files,
> exact changes, and a **Verify** step. Run the verify step before moving on. Stop at each
> **CHECKPOINT** and report back to the user: the user makes every git commit themselves.
> Never run `git commit` or `git push`, and never add `Co-Authored-By` trailers.

## 0. What the review found

The app is a static Vite + React SPA with no server code. Stockfish runs as single-threaded
WASM in a Web Worker, data lives in IndexedDB (Dexie) and localStorage, and the only network
calls go from the browser to `api.chess.com`, `lichess.org` and `explorer.lichess.ovh`. All
three allow CORS. The app is a good fit for Vercel's static hosting, and `npm run build`
already passes (checked 2026-12-11, Vite 6.4, 2.2 s).

Measured build output:

| Asset | Raw | gzip | Loaded when |
|---|---|---|---|
| `assets/index-*.js` (main chunk) | 349 KB | 111 KB | always |
| `assets/vendor-*.js` | 142 KB | 43 KB | always |
| `assets/openingTree-*.json` | 779 KB | 137 KB | Openings tabs |
| `assets/puzzleBank-*.json` | 505 KB | 214 KB | Tactics |
| `stockfish/*.wasm` | 1.85 MB | 1.20 MB | engine tabs |

First load is about 160 KB gzipped, which is fine. Performance work is optional (Phase 8).

### Problems to fix before going public, ranked

| # | Problem | Impact if ignored | Phase |
|---|---|---|---|
| 1 | Large uncommitted working tree: 27 modified files, 20+ untracked, including `vercel.json`, `public/sw.js` and `src/data/puzzleBank.json` | Vercel builds from git, so the deploy would be missing files or fail | 1 (user) |
| 2 | Stale chunks after a redeploy: an open tab lazy-loads `/assets/OldHash.js`, which no longer exists, and gets a 404 | "Section hit a problem" errors for every user who has a tab open during a deploy | 3 |
| 3 | `/stockfish/*` is served `immutable` for 1 year at an **unversioned** URL, and the service worker caches it cache-first forever | After a Stockfish upgrade, returning users keep the old JS/WASM pair indefinitely (possible mismatch, broken engine) | 4 |
| 4 | Hashed `/assets/*` files have no long-cache header (Vercel's default is `max-age=0, must-revalidate`) | Every visit revalidates about 35 files plus 1.3 MB of JSON | 2 |
| 5 | HSTS header sets `includeSubDomains; preload` | On a custom domain this forces HTTPS on **every subdomain** and is hard to undo once on the preload list | 2 |
| 6 | No `LICENSE`. Stockfish (GPL-3.0) and chessground (GPL-3.0-or-later) are bundled, and hosting publicly counts as distributing | Licence non-compliance | 6 (user decision) |
| 7 | Safari / iOS deletes IndexedDB and localStorage for sites not visited for 7 days (ITP) | iPhone users silently lose all progress | 5 |
| 8 | User data is tied to the **origin** (domain) | Switching from `*.vercel.app` to a custom domain later loses everyone's progress; preview URLs each have separate empty data | 9 (user decision) |
| 9 | Desktop-only wording ("stored on this computer", "offline app") and a PWA manifest with only an SVG icon | Confusing text; Chrome/Android won't offer "Install app" without PNG 192/512 icons | 7 |
| 10 | No Node version pinned; local is Node 26, which Vercel does not offer | Build differences between local and Vercel | 2 |
| 11 | No `CLAUDE.md` | Every future agent session re-discovers the architecture (slow and costly) | 10 |

Already handled, no work needed:
- No SPA rewrites needed: navigation is tab state, not URL routes. **Do not add a catch-all
  rewrite to `index.html`.** It would turn missing-chunk 404s into `200 text/html`, which breaks
  problem #2 handling and the service worker.
- No COOP/COEP headers needed: the engine is the single-threaded build and does not use
  `SharedArrayBuffer`. If a multi-threaded Stockfish is ever adopted, that changes (see risks).
- The Stockfish JS contains no `eval` / `new Function`, so the CSP's `'wasm-unsafe-eval'` is enough.
- `index.html` has no inline scripts, so the CSP needs no `'unsafe-inline'` for scripts.
- Tauri-only UI (`UpdaterCard`) already returns `null` on the web.
- `postinstall` copies Stockfish from `node_modules` and runs on Vercel's `npm ci`.

## Ground rules for the implementer

1. **The desktop app shares this code.** `src-tauri/tauri.conf.json` builds from `../dist`.
   Every change must keep `npm run build` working for both. Don't edit `src-tauri/` except where
   a step says so.
2. **CSP lives in two places:** `vercel.json` (web) and `src-tauri/tauri.conf.json` (desktop).
   If you change `connect-src` or similar in one, check whether the other needs it too.
3. **IndexedDB schema:** never edit an existing `this.version(n)` block in `src/db/database.ts`.
   Add `version(n+1)`. Live users' databases depend on this.
4. Make small, surgical edits. Don't reformat files or rename things outside the step.
5. After every phase: `npm run build` must pass with no new TypeScript errors.

---

## Phase 1: Clean baseline (USER)

**CHECKPOINT (user action):** commit the current working tree to `main` (or a branch) and push.
Everything under "Untracked" in `git status` that the app imports **must** be committed,
especially:
`vercel.json`, `public/sw.js`, `src/data/puzzleBank.json`, `src/data/puzzleBank.ts`,
`src/data/openingEncyclopedia.ts`, `src/analysis/openingAdvisor.ts`, `src/features/tactics/*`,
`src/features/review/RetryMistakes.tsx`, `src/features/review/ReviewCoachCard.tsx`,
`src/features/settings/LichessTokenCard.tsx`, `src/features/dashboard/accountProgress.ts`,
`src/features/openings/humanExplorer.ts`, `scripts/build-puzzle-bank.mjs`.

Recommended: make a branch `deploy/vercel` for Phases 2–8 so `main` stays deployable.

**Verify (agent, after user commits):**
```bash
git status --porcelain            # expect empty
rm -rf dist && npm run build      # expect success
```

---

## Phase 2: Vercel configuration

### 2a. `vercel.json`: replace the whole file

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "vite",
  "installCommand": "npm ci",
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        {
          "key": "Content-Security-Policy",
          "value": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' https://api.chess.com https://lichess.org https://explorer.lichess.ovh; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
        },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "X-Frame-Options", "value": "DENY" },
        { "key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()" },
        { "key": "Strict-Transport-Security", "value": "max-age=63072000" }
      ]
    },
    {
      "source": "/assets/(.*)",
      "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }]
    },
    {
      "source": "/stockfish/(.*)",
      "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }]
    },
    {
      "source": "/sw.js",
      "headers": [{ "key": "Cache-Control", "value": "no-cache" }]
    },
    {
      "source": "/manifest.json",
      "headers": [{ "key": "Cache-Control", "value": "public, max-age=0, must-revalidate" }]
    }
  ]
}
```

What changed and why:
- Explicit `framework`, `installCommand`, `buildCommand`, `outputDirectory`, so settings don't
  depend on dashboard auto-detection.
- `/assets/*` is now immutable. These file names are content-hashed, so this is safe.
- HSTS without `includeSubDomains; preload` (problem #5). `*.vercel.app` already gets HSTS from
  Vercel. Only re-add `preload` if the user owns the apex domain and wants it on the preload list.
- `/stockfish/*` stays immutable, but that is **only safe after Phase 4** versions its URL.
  Phase 2 and Phase 4 must ship in the same deploy.
- Added `manifest-src 'self'` explicitly (already covered by `default-src`; this just documents it).
- **No `rewrites`.** See section 0.

### 2b. Pin the Node version

In `package.json`, add at top level (after `"type"`):
```json
"engines": { "node": "22.x" },
```
Vercel reads this to pick its Node runtime. 22.x is the safe LTS choice. 24.x works too if the
Vercel project settings list it. Don't use `>=` ranges, because Vercel warns and may float majors.

### 2c. `.vercelignore` (new file)

This only matters for `vercel` CLI uploads. `src-tauri/` is **2.7 GB** locally because of
`target/`, and a CLI deploy would try to upload it.
```
src-tauri
dist
node_modules
*.log
```

**Verify:**
```bash
node -e "JSON.parse(require('fs').readFileSync('vercel.json','utf8')); console.log('vercel.json ok')"
node -e "console.log(require('./package.json').engines)"
npm run build
```

---

## Phase 3: Recover from stale chunks after a redeploy (problem #2)

Every tab except Dashboard is `React.lazy`. When a new deploy replaces the hashed files, an
already-open tab still references the old names. Vite fires `vite:preloadError` on the window
when a dynamic import fails.

### 3a. `src/main.tsx`: add before `ReactDOM.createRoot(...)`

```ts
// A redeploy replaced the hashed chunks this tab was built against, so a lazy tab
// failed to load. Reload once to pick up the new build; the timestamp guard stops a
// reload loop if the failure is real (e.g. offline), letting the ErrorBoundary show it.
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'kf-chunk-reload-at';
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(KEY) ?? 0);
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* storage blocked: still try one reload */
  }
  if (Date.now() - last < 10_000) return;
  event.preventDefault();
  window.location.reload();
});
```

### 3b. `src/components/ErrorBoundary.tsx`: fallback for chunk errors

In `render()`, detect a chunk-load failure and offer a full reload instead of "retry this
section" (retrying re-throws, because `React.lazy` caches the rejected promise):

```ts
const isChunkError = /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i
  .test(this.state.error.message);
```
When `isChunkError` is true, change the button to `window.location.reload()` with the label
"Reload app" and the message "KnightForge was updated. Reload to get the latest version."
Keep the existing behaviour otherwise.

**Verify:** `npm run build` passes. The manual test happens after deploy (Phase 11, step 7).

---

## Phase 4: Version the Stockfish URL and harden the service worker (problem #3)

Goal: the engine URL changes whenever the `stockfish` npm version changes, so `immutable` and the
service worker's cache-first strategy become correct.

### 4a. Add Node types (needed to read `package.json` in `vite.config.ts`)
```bash
npm i -D @types/node@^22
```

### 4b. `scripts/copy-stockfish.mjs`: copy into a versioned folder and include the licence

Replace the body so it:
1. Reads `version` from `node_modules/stockfish/package.json`.
2. Deletes every entry in `public/stockfish/` except the `<version>` folder. That removes the
   old flat files.
3. Copies `stockfish-19-lite-single.js`, `stockfish-19-lite-single.wasm` **and**
   `Copying.txt` (from `node_modules/stockfish/Copying.txt`, the GPL text) into
   `public/stockfish/<version>/`.
4. Logs `Copied ... -> public/stockfish/<version>/...`.

Note: `node_modules/stockfish/bin/` holds the binaries and `Copying.txt` is at the package root.
Check both paths exist and throw a clear error if one is missing (keep the current style).

### 4c. `vite.config.ts`: expose the version

```ts
import { readFileSync } from 'node:fs';
// ...
const stockfishVersion: string = JSON.parse(
  readFileSync(new URL('./node_modules/stockfish/package.json', import.meta.url), 'utf8')
).version;
```
Add to the returned config: `define: { __STOCKFISH_VERSION__: JSON.stringify(stockfishVersion) },`

### 4d. `src/vite-env.d.ts`: append
```ts
declare const __STOCKFISH_VERSION__: string;
```

### 4e. `src/engine/stockfishController.ts` (line ~52)
```ts
`${import.meta.env.BASE_URL}stockfish/${__STOCKFISH_VERSION__}/stockfish-19-lite-single.js`,
```
The worker finds its `.wasm` next to itself, so moving both files together keeps that working.
**Grep for any other `stockfish/` path string in `src/` and `scripts/`** (for example
`scripts/verify-drills.mjs` or `build-opening-tree.mjs` may load the engine from
`node_modules` directly, which is fine, or from `public/`, which must be updated).

### 4f. `public/sw.js`: three fixes
1. Bump `CACHE_NAME` to `'knightforge-static-v2'`. The existing `activate` handler deletes v1,
   which still holds the unversioned engine.
2. Prune only `assets/` entries, never `stockfish/`. Today the 80-entry LRU deletes the
   oldest entries first, and the 1.8 MB WASM is one of the oldest, so it gets evicted after 2–3
   deploys. Filter the keys:
   ```js
   const assetKeys = keys.filter((k) => new URL(k.url).pathname.slice(basePath.length).startsWith('assets/'));
   if (assetKeys.length > MAX_CACHED_ASSETS) { /* delete oldest assetKeys only */ }
   ```
3. Keep the offline fallback fresh. In the `navigate` branch, on a successful network response,
   `cache.put(new URL('./', self.registration.scope), response.clone())` when `response.ok`.
   Today it only stores the `index.html` from install time, which points at chunk names that
   no longer exist after a few deploys.

**Verify:**
```bash
rm -rf public/stockfish && npm run setup-engine
ls public/stockfish/*/          # expect the .js, .wasm, Copying.txt in a version folder
npm run build
ls dist/stockfish/*/
npx vite preview --port 4173    # then open http://localhost:4173, go to Review or Situations,
                                # confirm the engine boots (no 404 in Network tab for stockfish/)
```
Also run `npm run verify-drills` if it uses the engine, to confirm nothing else broke.

**CHECKPOINT:** report to the user. Suggested commit: "Version engine URL, add cache headers, stale-chunk reload".

---

## Phase 5: Keep data durable on the web (problem #7)

### 5a. Request persistent storage
Add a small helper in `src/db/database.ts`:
```ts
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
```
Call it **after a user gesture that creates data, not on page load** (Firefox shows a permission
prompt). The cleanest hook is the first time something is saved: call it from Settings (see 5b),
and once (guarded by a localStorage flag `kf-persist-asked`) the first time a game review or
puzzle attempt is saved. Skip it inside Tauri (`'__TAURI_INTERNALS__' in window`).

### 5b. Settings: "Your data" card
In `SettingsView.tsx`, next to Export/Import, show:
- Status: "Protected from automatic clearing" / "Browser may clear this data", from `navigator.storage.persisted()`.
- A "Protect my data" button that calls `requestPersistentStorage()`.
- One line: "Progress is stored in this browser only. Export a backup to move it to another device or browser."
Web only. Hide it in Tauri.

### 5c. (Optional, recommended) Backup reminder
On Dashboard, if `reviewedGames + nemesisCards > 0` and the last export was over 30 days ago
(store `kf-last-export-at` in `handleExport`), show a dismissible one-line banner linking to
Settings. Skip this if the user wants a minimal first deploy.

**Verify:** `npm run build`. In `vite preview`, Settings shows the status, and clicking the button flips it in Chrome.

---

## Phase 6: Licensing (problem #6). USER DECISION FIRST

**Ask the user before doing this phase.** The repo is public on GitHub
(`MaxMil45/Chess_Project`). It bundles Stockfish (GPL-3.0) and chessground
(GPL-3.0-or-later). Serving the built app to the public distributes that code, so the app
should be released under a GPL-compatible licence with source available. The repo being
public satisfies the source part.

Recommended, once the user agrees:
1. Add `LICENSE` with the GPL-3.0 text. Set `"license": "GPL-3.0-or-later"` in `package.json`.
2. Add an "About & licences" section to Settings (web and desktop) with:
   - a link to the source: `https://github.com/MaxMil45/Chess_Project`
   - Stockfish: GPL-3.0, with links to `/stockfish/<__STOCKFISH_VERSION__>/Copying.txt` and https://github.com/official-stockfish/Stockfish
   - chessground: GPL-3.0-or-later
   - Lichess puzzle database and `chess-openings`: CC0 (credit lichess.org)
   - Chess.com and Lichess data are fetched from their public APIs; the app is not affiliated with either.
3. Make sure no Chess.com name or logo appears in branding (the README says "Chess.com-inspired",
   which is fine in a README but should not appear in the app UI or metadata).

---

## Phase 7: Web-appropriate text, manifest and icons (problem #9)

### 7a. Wording. Use "this device / this browser", not "this computer"
Known spots (grep `on this computer|your computer|offline` in `src/` for more):
- `src/features/settings/LichessTokenCard.tsx:19`: "stored only in this browser and sent only to Lichess."
- `src/features/stats/StatsView.tsx:446`: "games stored on this device."
- `src/features/openings/LearnView.tsx:452`: fine as is.

Leave `UpdaterCard.tsx` alone (desktop only). Use wording that is true on both platforms.

### 7b. `public/manifest.json`
```json
{
  "id": "/",
  "name": "KnightForge — Chess Training",
  "short_name": "KnightForge",
  "description": "Chess training with a built-in Stockfish 19 engine: tactics, openings, game review, pawn races and vision drills.",
  "start_url": "./",
  "scope": "./",
  "display": "standalone",
  "background_color": "#161512",
  "theme_color": "#81b64c",
  "icons": [
    { "src": "./favicon.svg", "sizes": "any", "type": "image/svg+xml" },
    { "src": "./icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "./icons/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "./icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```
If `"id": "/"` conflicts with a non-root `VITE_BASE_PATH`, drop the `id` line. Vercel uses `/`.

### 7c. PNG icons
`src-tauri/icons/` already has PNGs. Check the size of `icon.png` by reading its header:
```bash
node -e "const b=require('fs').readFileSync('src-tauri/icons/icon.png');console.log(b.readUInt32BE(16),'x',b.readUInt32BE(20))"
```
- If it's ≥ 512 px: copy it to `public/icons/icon-512.png`.
- For 192: use `Square284x284Logo.png` only if no exact 192 exists. Browsers scale down, but a
  real 192 is better. If no image tool is available, **ask the user** to export 192/512 PNGs
  rather than adding an image-processing dependency.
- Add `public/icons/apple-touch-icon.png` (180×180, or the 256 `128x128@2x.png` as an
  acceptable fallback). In `index.html` add
  `<link rel="apple-touch-icon" href="%BASE_URL%icons/apple-touch-icon.png" />`.

### 7d. `index.html` meta
Add `<meta property="og:image" ...>` only if a social image exists. Otherwise skip it.
The current description is already web-appropriate.

**Verify:** `npm run build`. In `vite preview`, DevTools → Application → Manifest shows no errors and the icons load.

**CHECKPOINT:** report to the user. Suggested commit: "Web storage persistence, manifest icons, web wording".

---

## Phase 8: Performance (OPTIONAL, measure first)

Current numbers are acceptable: about 160 KB gzipped on first load, with the engine and data
lazy. Only do this if a Lighthouse run on the deployed site shows Performance below 85 on mobile.
- The main chunk (349 KB raw) includes `DashboardView`'s eager imports of `data/situations`,
  `data/pawnRaces`, `data/tactics`, `review/progress` and, through `accountProgress.ts`,
  `analysis/openingAdvisor.ts` (28 KB source). If needed, change `accountProgress.ts` to
  `await import('../../analysis/openingAdvisor')` inside the function that uses
  `resolveCourseName`.
- Run `npx vite-bundle-visualizer` (no install needed) to see what's actually in the chunk before cutting anything.
- Don't precompress or minify the JSON by hand. Vercel serves Brotli automatically.

---

## Phase 9: Domain decision (USER, before sharing the link)

IndexedDB and localStorage are scoped to the exact origin. Decide the **final** domain before
anyone starts using the site:
- Free: `knightforge.vercel.app`, or whatever name is free. Set it in Vercel → Project → Domains.
- Custom domain: add it now. Moving later means users must Export → Import manually.
- Preview deployments (`*-git-branch-*.vercel.app`) each have separate, empty storage. That's
  expected, so tell testers.

Also note: **Vercel Hobby is for non-commercial use only.** If the site will ever take payments
or ads, it needs the Pro plan. Pro also includes **Skew Protection**, which removes problem #2
at the platform level, but keep the Phase 3 code anyway.

---

## Phase 10: `CLAUDE.md` (makes future agent runs cheaper)

Create a concise `CLAUDE.md` at the repo root, under 60 lines, with:
- **Commands:** `npm run dev`, `npm run build` (runs `tsc -b` + vite), `npx vite preview`, `npm run setup-engine`, `npm run verify-drills`, `npm run app:dev` / `app:build` (Tauri).
- **Architecture map:** `src/App.tsx` is a tab switcher (no router); `src/features/<tab>/`;
  `src/engine/stockfishController.ts` is the UCI worker wrapper; `src/db/database.ts` is Dexie;
  `src/data/*.json` are build-time data, fetched lazily via `?url`; `public/sw.js` is the service worker.
- **Invariants:** the web and the Tauri desktop app share all code. CSP lives in both
  `vercel.json` and `src-tauri/tauri.conf.json`. Dexie: only add new `version(n)` blocks. No
  SPA catch-all rewrite. The engine path is versioned via `__STOCKFISH_VERSION__`. Don't read
  `src/data/*.json` or `src-tauri/target/` (huge).
- **Workflow:** the user makes all commits. No `Co-Authored-By` trailers.

---

## Phase 11: Deploy and verify (USER + agent)

### Deploy (user, in the Vercel dashboard)
1. vercel.com → Add New → Project → Import `MaxMil45/Chess_Project`.
2. Framework: Vite (auto-detected; `vercel.json` overrides it anyway). Root directory: `./`. No env vars.
3. Project Settings → Node.js version: match `engines` (22.x).
4. Production branch: `main`. Merge `deploy/vercel` into `main` when the preview passes the checks below.
5. Optional: Settings → General → Vercel Toolbar → off for previews. The CSP blocks the toolbar
   script and would log a console error. That's harmless, but noisy during testing.

### Verify (agent can run these against the preview URL; replace `$URL`)
```bash
URL=https://<deployment>.vercel.app
curl -sI $URL/ | grep -iE 'content-security|strict-transport|x-frame'
IDX=$(curl -s $URL/ | grep -o '/assets/index-[^"]*\.js' | head -1)
curl -sI $URL$IDX | grep -i cache-control                        # expect immutable
SF=$(ls dist/stockfish)                                            # local version folder name
curl -sI -H 'Accept-Encoding: br, gzip' $URL/stockfish/$SF/stockfish-19-lite-single.wasm \
  | grep -iE 'content-type|content-encoding|cache-control'        # expect application/wasm, immutable
curl -sI $URL/sw.js | grep -i cache-control                       # expect no-cache
curl -s -o /dev/null -w '%{http_code}\n' $URL/assets/missing-123.js   # expect 404, NOT 200
```

### Manual browser checklist (user)
1. DevTools Console on every tab: **no CSP violations**, no 404s.
2. Review → import a Chess.com game and a Lichess game → analysis runs (engine boots).
3. Tactics → puzzles load; Puzzle Rush works.
4. Openings → tree loads; with a Lichess token, real-player data shows.
5. Stats → Chess.com history download works.
6. Settings → Export, then Import in a private window: data round-trips.
7. **Stale-chunk test:** open the site on a tab you haven't visited yet (e.g. stay on Dashboard).
   Push a trivial change, wait for the deploy, then click Openings. The page should reload itself
   once and work.
8. Offline: visit once, go offline in DevTools, reload. The app shell loads and previously
   visited tabs work.
9. Phones: iOS Safari and Android Chrome. Check that the engine runs (watch for memory errors on
   older iPhones), the layout is usable, and "Add to Home Screen" works.
10. Lighthouse (mobile): note the Performance, Accessibility and Best Practices scores. Do
    Phase 8 only if Performance < 85.

---

## Risk register (things that can still go wrong)

| Risk | Likelihood | Mitigation |
|---|---|---|
| Vercel build fails in `postinstall` (stockfish binary path changes in a future npm version) | Low | Lockfile pins the version; copy script throws a clear error. Rerun `npm run setup-engine` locally after upgrades. |
| `npm ci` fails on lockfile mismatch (lockfile made with npm 11 / Node 26) | Medium | If it fails, regenerate the lockfile with Node 22 (`npx -p node@22 npm install`), or set `installCommand` to `npm install`. |
| `@tauri-apps/cli` downloads a Linux native binary during install | Certain, harmless | Adds about 10 s. It can't be split out without a workspace refactor, and that isn't worth it. |
| A bad service worker gets stuck in users' browsers | Low | Kill switch (below). `sw.js` is `no-cache`, so a fix propagates on the next visit. |
| Chess.com / Lichess API rate limits or CORS changes | Low | Each user calls from their own IP. Errors are already surfaced in the UI. Nothing to proxy. |
| Lichess explorer now needs a token, stored in localStorage (XSS would expose it) | Low | Strict CSP, no inline scripts, no third-party scripts. The token has no scopes. Keep it that way. |
| Someone later adds a multi-threaded Stockfish build | Later | Needs `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp`. COEP will **block the cross-origin fetches** to Chess.com/Lichess unless they send CORP headers. Test before switching. |
| Adding Vercel Web Analytics | Optional | The script and beacon are same-origin (`/_vercel/insights/*`), so the CSP needs no change. Mention it in a privacy note. |
| Dexie schema change after launch corrupts or blocks upgrades | Medium over time | Rule in CLAUDE.md: only add new versions. Test upgrades with an exported backup from production. |
| Desktop (Tauri) build broken by web changes | Low | After Phase 4, run `npm run app:dev` once to confirm the engine boots in the desktop window. |
| Storage evicted on iOS anyway (no persist on Safari unless installed to home screen) | Medium | Phase 5 backup reminder, and recommend "Add to Home Screen" to iPhone users. |

### Service worker kill switch (keep for emergencies; don't deploy unless needed)
Replace `public/sw.js` with the following and deploy. Every client unregisters on its next visit:
```js
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key);
    await self.registration.unregister();
    for (const client of await self.clients.matchAll()) client.navigate(client.url);
  })());
});
```

## Out of scope (deliberately)
- No backend, auth, or cloud sync. Progress stays per-browser.
- No URL routing or deep links. That's a nice-to-have later (hash routing keeps it rewrite-free).
- No switch to `vite-plugin-pwa`. The hand-written SW is small and, after Phase 4, correct.
