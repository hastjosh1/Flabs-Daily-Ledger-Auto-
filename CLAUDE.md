# Daily Ledger — Project Brief for Claude Code

Lab billing & cash-reconciliation app built for **Accurate Laboratory** (Mandvi, Kutch).
Owner: KD. This file is the onboarding doc for any future Claude Code session working on it.

## What this app does

Every day the lab exports a billing sheet (Patient, Doctor, Amount, Paid, Due, Net). This app:

1. Imports that sheet, lists every patient, and lets KD assign **who received each
   payment** (a staff member, or "Online" for UPI/bank transfers).
2. On a reconcile screen, tracks **old dues collected today**, **team expenses**,
   and computes a **day-book style net accounting** + a per-person cash settlement.
3. Saves each day's full record so it can be reopened later (History tab).
4. Exports a printable PDF report and a full JSON backup for migration.

## The two files — keep them in sync

| File | What it is | How it's used |
|---|---|---|
| `DailyLedger.jsx` | The source of truth. A Claude.ai **artifact** (React component, default export `App`). | Runs inside claude.ai; persistence via `window.storage` (Claude's built-in KV store, per-account, not portable outside the artifact). |
| `DailyLedger.html` | A **standalone bundle** of the exact same `App.jsx`, built with esbuild + a `window.storage` shim backed by `localStorage`. | Double-click to run offline on Windows/Mac, no install. Persistence is per-browser, per-machine (not shared with the artifact version). |

**Any change to app logic/UI must be made in `DailyLedger.jsx` and then re-bundled into
`DailyLedger.html`.** The two are not auto-synced — there's no build watcher, this is a
manual step (see "Rebuilding the standalone HTML" below). Never hand-edit
`DailyLedger.html` directly; it's a generated artifact (single minified `<script>` tag).

## Tech stack / constraints

- Plain React (hooks only), no build step required for the artifact version.
- Libraries used: `xlsx` (SheetJS, for reading .xlsx/.csv), `lucide-react` (icons).
- No `<form>` elements anywhere — Claude.ai artifacts don't submit them; all "Add" actions
  are plain buttons + onKeyDown Enter handling instead. **Do not reintroduce `<form>`.**
- No localStorage/sessionStorage calls in the artifact version — only `window.storage`
  (get/set/delete/list, all `await`ed, all wrapped in try/catch that falls back gracefully).
- Currency is INR, formatted via a shared `inr()` helper (₹, `en-IN` grouping).
- Fonts: Fraunces (headings), Inter (UI), IBM Plex Mono (all numbers) — loaded via
  Google Fonts `@import` inside the `<Style>` component's `<style>` tag.

## Data model (all state lives in the top-level `App` component)

- `staffList: string[]` — team member names. Persisted at `ledger:staff-list`.
- `rows: Row[]` — the day's patients. Each row:
  `{ id, date, patient, tests, doctor, amount, discount, paid, due, net, commission, manual? }`.
  `manual: true` rows were added by hand via "Add patient" (Alt+P) instead of imported —
  their numeric fields may be empty strings while being typed, so **always** coerce with
  `Number(x) || 0` when computing totals, never assume `r.paid` etc. are already numbers.
- `assignments: { [rowId]: { receiver, visitPerson, visitAmount, splitOnline } }`
  - `receiver` is either a staff name, `""` (unassigned), or a sentinel: `ONLINE`
    (`"__ONLINE__"`) or `DUE` (`"__DUE__"`) — both exported as consts, never hardcode.
  - `visitPerson`/`visitAmount` only apply when `receiver === ONLINE`: they record that a
    staff member's home-visit fee was bundled into that online payment.
  - `splitOnline` (added 2026-07-14): only for a **staff** receiver — the ₹ portion of a
    split payment that actually came online/UPI while the rest was cash. That amount is
    moved to the online total; `paid − splitOnline` stays as the staff member's cash.
  - `receiver === DUE` (added 2026-07-14): the sheet shows the row as paid but the money
    was never received. The paid amount is **excluded from every collected/cash total**
    and added to `dueOutstanding` instead; shown red as a reminder to fix status in Flabs.
- `dueCollections: DueEntry[]` — manual entries for old dues paid off today. Same shape
  idea as an assignment (`receiver`, `visitPerson`, `visitAmount`) plus `amount`, `note`,
  and optional `regId` (set when the entry was pulled from the due register).
- `dueRegister: RegEntry[]` (added 2026-07-14) — **persistent across days** at
  `ledger:due-register`: `{ id, patient, doctor, amount, fromDateIso, addedAt, cleared,
  clearedAt?, clearedOn?, auto? }`. A running list of who owes money. Populated three
  ways: (1) **automatically on save** — every row still owing (due > 0 or marked DUE)
  becomes an `auto: true` entry for that date; re-saving the same day rebuilds its
  uncleared auto entries (amounts stay current, cleared/manual entries untouched);
  (2) "+ due register" button on a due row; (3) manual add on the **Dues tab**.
  Collecting: the Dues tab (Alt+4, has search + Collect per row) or the **search box**
  in Reconcile's due-collections card (type name → Enter/click) pulls the entry into
  `dueCollections` (amount stays editable — discounts happen after) and marks it
  `cleared`. Removing that due-collection row un-clears it (via `regId`). Collect is
  blocked with a toast when no day is open (`billDateIso` empty). The Dues nav tab
  shows a red badge with the pending count.
- `expenses: ExpenseEntry[]` — `{ id, amount, receiver, note }`, deducted from that
  receiver's cash.
- `billDateIso` — the day this record is for (`YYYY-MM-DD`), guessed from the sheet's
  first row date, editable via a date input.
- `savedIndex` — lightweight list of saved days (for the History screen), persisted at
  `ledger:saved-index`. Full records live separately at `ledger:record:{dateIso}`.

## Receiver colours & themes (added 2026-07-14)

Each phlebotomist/staff member gets a stable colour hashed from their name
(`staffColor()` → `STAFF_PALETTE`, 12 vivid colours chosen to read on both light and
dark surfaces). **Green and red are deliberately kept out of the palette**: green
(`ONLINE_COLOR #16A34A`) is reserved for Online, red (`DUE_COLOR #DC2626`) for Due.
`receiverColor()` maps any receiver value to its colour; applied as inline style on the
receiver `<select>` and as a dot + name colour on the per-receiver summary cards.

**Dark theme**: `theme` state persisted at `ledger:theme`; toggle via the moon/sun
button in the TopBar or `Alt+T`. Implementation: `.ldg-root.is-dark` overrides the CSS
variables plus targeted rules for hardcoded light backgrounds (pills, banners, visit
fields, netacc highlight rows, inputs). A `useEffect` also syncs `document.body` AND
`document.documentElement` backgrounds — the shell styles `<html>` too, and html paints
the page canvas, so skipping it leaves a light strip above the app in dark mode. Print
report is unaffected (print CSS forces white).

**Mac compatibility**: shortcut matching uses **`e.code`** (physical keys), not `e.key` —
on Mac, Option+letter produces a different character (Option+P → "π") so `e.key` checks
break there. Footer hints show ⌥/⌘ via `IS_MAC`/`ALT_LABEL`/`CTRL_LABEL`. Keep any new
shortcuts on `e.code`.

## Weekly auto-backup (added 2026-07-14)

On open (standalone HTML only), if 7+ days since the last one (`ledger:last-auto-backup`),
the app POSTs its full backup JSON (now **version 3** — includes `dueRegister`) to the
local helper server's `POST /backup`, which writes it to `backups/` inside the ledger
folder. Deliberately delayed ~4s after load so it doesn't stomp the "Loaded N patients"
toast. If the helper isn't running it warns and retries next open; the manual Export in
History always works regardless. `importBackup` handles both v2 and v3 (merges
`dueRegister` by id).

## Business logic — the parts that are easy to get wrong

This is the part most likely to need re-explaining to a future session, so read carefully
before touching `totals` (the big `useMemo` in `App`).

### Online payments vs. visit charges — THIS IS NOT ADDITIVE THE OBVIOUS WAY

When a payment is marked **Online**, the `paid` amount is the **lab payment only**.
If a home-visit fee was bundled into that same online payment, it is tracked *separately*
via `visitPerson` + `visitAmount`, and it is **added on top**, not included in `paid`.

So for a row with `paid = 400`, `receiver = ONLINE`, `visitPerson = "Suresh"`, `visitAmount = 100`:

- Online bank total gets **500** (400 lab payment + 100 visit charge).
- Suresh's cash-in-hand is reduced by **100** (he owes the lab that amount, because he
  presumably already collected it from the patient in some other form, or the lab is
  fronting his visit fee from the cash drawer — see the "Visit payouts" line in the net
  accounting block).
- The lab payment portion (400) does NOT touch any staff member's cash bucket — it's
  100% online money.

This same logic applies identically to `dueCollections` entries when
`receiver === ONLINE`.

Do not "simplify" this by folding visit amount into the online payment amount the user
types — they are deliberately two separate fields because the visit charge is not part
of the lab's billed amount for that patient.

### Marked-DUE and split-online (added 2026-07-14) — also easy to get wrong

In the `rows.forEach` of `totals`: a row with `receiver === DUE` is handled FIRST and
`return`s early — its `paid` never touches `paidFromBills` or any cash bucket; it's added
to `dueOutstanding` and counted in `markedDueCount/markedDueAmount`. A staff-receiver row
may carry `splitOnline`: that clamped amount is added to `onlineFromBills` (and
`splitOnlineTotal`), and only `paid − splitOnline` goes to the staff member's
`cashFromBills`. Do not let a DUE row leak into any collected/online total, and do not
double-count the split portion as both cash and online.

### Net accounting block (`NetAccounting` component) — KD's day-book format

This mirrors a physical ledger sheet KD showed us (see conversation history / screenshot
if available). The exact order and labels matter — KD will notice if this drifts:

```
Today's payment collected (bills)      = sum(paid) across all rows
Due cleared today                      + = sum(dueCollections amounts)
Total                                  = collected + due cleared         [highlighted row]
Total expense                          − = sum(expenses amounts)         (visits NOT included)
Net amount                             = Total − expenses                [highlighted row]
Online payment received                − = onlineFromBills + onlineFromDue (lab portion only)
Visit payouts given from cash          − = sum of all visit amounts       (only shown if > 0)
Final cash in hand                     = Net amount − online − visit payouts   [strong row]
```

**Visits are explicitly excluded from "Total expense"** — KD was clear about this
("the visit is its standalone thing, it is not expense of the lab"). If a future request
asks to change how expenses are categorized, do NOT let visit payouts leak into the
expense total; they have their own line for exactly this reason.

The same block (same numbers, same order) is duplicated in `PrintReport` for the PDF —
if you change the formula in `NetAccounting`, mirror the change in `PrintReport`'s inline
JSX (it's computed separately there, not shared via props — a small duplication that
would be worth refactoring into a shared `computeNetAccounting(totals)` helper if this
logic grows further).

### Per-receiver settlement (`totals.receiverRows`)

For each staff member: `cashFromBills + cashFromDue − expenses − visitPayout = netCashInHand`.
This can go **negative** (if someone's visit payout exceeds the cash they collected) —
that's intentional and means the lab owes them, not a bug.

### Unassigned bucket

Any paid row with no receiver chosen falls into a synthetic `"Unassigned"` bucket so the
money isn't silently dropped from totals. The Import screen and Summary screen both show
a warning banner when `unassignedPaidAmount > 0`.

### Re-import merge logic (`handleFile`, the `isMerge` branch)

When a file is imported while `rows.length > 0` already (i.e. "Replace file" used later
in the day because new patients arrived), we do NOT wipe existing work:

- Rows are matched between old and new by a composite key:
  `patient name (lowercased, trimmed) | net | paid | due`. Matched rows **keep their
  original `id`**, so their `assignments` entry (receiver/visit) survives untouched.
- Unmatched new rows are genuinely new patients — appended, unassigned, triggering the
  warning banner.
- Any row with `manual: true` (added via Alt+P) is preserved across re-imports; it's
  never touched by the matching logic since manual rows are excluded from the "existing"
  match pool.
- If an existing patient's amount changes between exports (e.g. they paid off part of
  their due later), the row key changes and it will look like a "new" row — this is a
  known limitation, not a bug; only that one row needs re-assigning.
- `dueCollections`/`expenses`/`billDateIso` are only reset on a **fresh** import
  (`!isMerge`), never on a merge.

## Keyboard-first UX

KD explicitly asked for minimal-mouse operation. Current shortcuts (global `keydown`
listener in `App`, see the `keyCtx` ref + `useEffect`):

- `Alt+1` / `Alt+2` / `Alt+3` — Import / Reconcile / History screens
- `Alt+4` — Dues screen (pending due register); `Alt+T` — toggle dark theme
- `Alt+Enter` — go to Reconcile (only from Import, only if rows loaded)
- `Alt+P` — add a manual patient row (focuses the name field)
- `Alt+L` — load/merge the fetched Flabs sheet (see "Flabs auto-fetch" below)
- `Alt+D` — add a due-collection row (focuses the note field)
- `Alt+X` — add an expense row (focuses the purpose field)
- `Ctrl/Cmd+S` — save the day
- Inside any `<select>` (receiver dropdowns), typing a letter jumps to/cycles through
  options starting with that letter (`typeToPick` helper) — mimics native `<select>`
  behavior but scoped to just staff names + "Online", and repeatable (press again to
  cycle to the next match).
- `Enter` in a due/expense amount input adds another row and focuses it (rapid entry).
- Focus rings are intentionally strong (`box-shadow` on `:focus`/`:focus-visible`) so
  keyboard position is always visible.
- The shortcuts are listed in a small footer bar (`.ldg-keys`) that's hidden in print.

If you add new actions, prefer adding a keyboard path too and updating both the
`keyCtx`/`onKey` handler and the `.ldg-keys` footer hint.

## Storage keys (Claude artifact `window.storage`, all `shared:false`)

- `ledger:staff-list` → `string[]`
- `ledger:saved-index` → `{ dateIso, savedAt, netCashToDeposit, onlineCollectedTotal, patientCount }[]`
- `ledger:record:{dateIso}` → full day record: `{ dateIso, savedAt, fileName, rows,
  assignments, dueCollections, expenses, totals }`

`openSavedRecord` includes a small normalizer for records saved by older app versions
(back when mode was `"cash"|"online"` per row instead of `receiver === ONLINE`) — keep
that normalizer if you change the assignment shape again, or old saved days will fail
to load correctly.

## Backup / restore (History screen)

- **Export**: pulls every record referenced in `savedIndex` from storage, bundles with
  `staffList` + `savedIndex` into one JSON (`{ app: "daily-ledger", version: 2,
  exportedAt, staffList, savedIndex, records }`), downloads as
  `daily-ledger-backup-{date}.json`.
- **Import**: validates `data.app === "daily-ledger"`, merges staff list
  (case-insensitive de-dupe), writes every record from the backup (backup wins on
  same-date conflicts), merges the index (backup's entries replace matching dates,
  keeps everything else untouched).
- If the export payload shape changes, bump `version` and add a migration branch in
  `importBackup` rather than breaking old backups.

## PDF / print report (`PrintReport` component + `@media print` CSS)

- Rendered *always* (hidden via `.ldg-report { display: none }`), only shown via
  `@media print` when `onPrint` calls `window.print()`. The rest of the app
  (`.ldg-screens`) is hidden in print via the same media query.
- Contains: summary strip, the net-accounting day-book table (duplicated logic, see
  above), full patient list, due collections, expenses, and a settlement table with a
  blank **signature column** per receiver plus a "Verified by" line — this is meant to
  be physically signed after printing, so don't remove the blank cells thinking they're
  unused space.
- Test changes to this by generating an actual PDF (see "Testing" below) — CSS that
  looks fine on screen can overflow/paginate badly in print.

## Flabs auto-fetch & auto-load (added 2026-07-09)

KD's lab software is **Flabs LIS** (`https://lab.flabslis.com/finance/analysis`). A
Playwright tool at `flabs-fetch/fetch-today.js` (launcher: `Get Today Sheet.cmd` at the
repo root) downloads today's billing Excel and writes two files next to
`DailyLedger.html`:

- `flabs-YYYY-MM-DD.xlsx` — the raw export (kept for manual import / records)
- `today-sheet.js` — sets `window.__FLABS_TODAY__ = { date, fileName, fetchedAt, b64 }`
  (b64 = the xlsx bytes). The HTML shell loads it via
  `<script src="today-sheet.js"></script>` **before** the app bundle; a missing file is
  just a harmless 404.

In `DailyLedger.jsx`: `getFlabsToday()` reads the global (guarded — in the claude.ai
artifact it never exists, feature is dormant), `flabsSheetAsFile()` wraps the base64 as
a File-like object so it flows through the **exact same `handleFile()` path** as a
manually chosen file, including all merge logic. On startup (once `ready`), the sheet is
auto-imported **only if its `date` equals the local today** — a stale file (yesterday's
fetch) is never loaded silently. Uses local-date comparison, NOT `toISOString()` (UTC
would be yesterday before 5:30 AM IST).

**Live refresh (Alt+L)**: `Alt+L` / the "Refresh from Flabs" toolbar button / the
dropzone's Flabs button all call `refreshFromFlabs()`, which first tries the local fetch
server at `http://127.0.0.1:8787/fetch-today` (`flabs-fetch/server.js` — a tiny
localhost-only HTTP wrapper around the same Playwright fetch, started minimized by
`Get Today Sheet.cmd`; it dedupes concurrent requests via an in-flight promise so double
Alt+L can't race two Chromes on one profile). A fresh pull takes ~10-20s (a Chrome
window flashes); the new sheet merges straight into the open ledger, assignments
preserved. If the server isn't running it falls back to the cached
`window.__FLABS_TODAY__` sheet with a warning toast. The buttons render even with no
cached sheet (labelled "Fetch latest from Flabs"), since the live path works regardless.

The fetch tool itself: shared logic in `flabs-fetch/fetch-lib.js` (used by both the
`fetch-today.js` CLI and `server.js`); persistent Chrome profile in
`flabs-fetch/chrome-profile` (gitignored — log in once; if the session expires the
script waits up to 5 min on the login page). It reads `flabs-fetch/config.json`
(gitignored; copy from `config.example.json`) for `ledgerDir` / `analysisUrl` so the
tool is portable to other machines/labs. Flabs is an SPA — the login screen appears at
the SAME url, so readiness is detected by waiting for the Exports button, not the URL.
On success the .cmd starts server.js (minimized) and auto-opens DailyLedger.html.

Verification tests: `flabs-fetch/test-autoload.js` (data-driven — computes expected
counts/totals from the sheet files themselves, works any day; needs a
`build/today-sheet.js` dated today) and `flabs-fetch/test-live-fetch.js` (drives a REAL
Alt+L live pull; server.js must be running). Both contain machine-specific absolute
paths — adjust before running elsewhere. Note both fetch REAL data if the server is up,
so patient counts/totals in assertions must never be hardcoded.

## Always-on server + live auto-import + auto-save (added 2026-07-22)

`flabs-fetch/server.js` was upgraded from a tiny on-demand Alt+L wrapper into the
**always-on "sleeping server"** that the lab PC is meant to run all day. It now:

- **Serves the ledger over HTTP** — `GET /`, `/DailyLedger.html`, `/today-sheet.js` from
  `LEDGER_DIR`. Binds `0.0.0.0` so `http://<pc-ip>:8787/` works from LAN devices. So the
  ledger can run at a URL, not just `file://`. **Origin caveat:** served `http://` and
  `file://` are different localStorage origins — data does not carry between them.
- **Auto-polls Flabs** every `pollMs` (config, default 180000). Each poll does the same
  `fetchToday()` (deduped via the `sharedFetch()` in-flight promise, shared with Alt+L),
  parses the patient-name column out of the xlsx (`patientNamesFromB64`, uses the bundled
  `xlsx` dep), and diffs it as a multiset vs the last poll (`diffNew`). The **first**
  successful poll only seeds the baseline (no notification spam for existing patients).
- **Pushes new patients over SSE** — `GET /events`. When new names appear it broadcasts
  `event: new-patients` `{ names, count, payload }`. `/latest` returns the last payload;
  a `: ping` keep-alive every 25s.
- Guarded so `require("./server")` (tests) exposes the helpers WITHOUT binding the port
  or launching Chrome — only `node server.js` (`require.main === module`) calls `start()`.

Client side (`DailyLedger.jsx`):
- `flabsServerBase()` replaced the hardcoded `http://127.0.0.1:8787` — returns
  `location.origin` when served over http (so LAN + same-origin work), else falls back to
  localhost:8787 for `file://`. Used by Alt+L fetch, the backup POST, and the SSE sub.
- A single `EventSource(flabsServerBase()+"/events")` subscription (kept fresh via
  `liveImportRef` to dodge stale closures, mirroring the existing `keyCtx` pattern)
  merges each pushed sheet through the normal `handleFile()` path and fires
  `notifyNewPatients()` — a toast plus a browser `Notification` (permission requested
  once; toast is the always-on fallback when denied).
- **Auto-save**: a debounced effect (2.5s) calls `handleSave({ silent: true })` whenever
  a day is open and rows/assignments/dueCollections/expenses change. `handleSave` gained
  a `silent` flag that suppresses toasts; `lastSavedAt` state drives the "Auto-saved
  HH:MM" chip next to the Save button on the Reconcile screen.

Config (`config.json`) gained `port`, `pollMs`, `autoPoll` (all optional; exported from
`fetch-lib.js`). `analysisUrl` stays `finance/analysis` — that's the export page the
Playwright fetch drives; don't change it to the bare `/analysis` dashboard.

Run scripts (repo root): `Start Ledger Server.cmd` (Windows, opens browser),
`Install Autostart (Windows).cmd` / `Uninstall Autostart (Windows).cmd` (hidden
login-start via `start-ledger-hidden.vbs` + a Startup shortcut), and
`start-ledger-server.sh` (Mac/Linux). The old `Get Today Sheet.cmd` / `get-today-sheet.sh`
one-shot launchers still work.

Verification done on Mac without real Flabs: `patientNamesFromB64`/`diffNew` unit-tested
with generated xlsx; a mock server served the real built HTML and pushed an SSE
`new-patients` event — confirmed live merge (row appeared) + silent auto-save (record +
index written to localStorage) + the auto-saved chip. The real `server.js` was booted
with `autoPoll:false` to confirm it serves `/`, `/events`, `/latest` without touching
Chrome.

## Rebuilding the standalone HTML

The `build/` folder in this repo has `entry.jsx` and `wrap.js` already — install deps
there once (`cd build && npm install`), then:

```bash
cd build
cp ../DailyLedger.jsx ./App.jsx
npx esbuild entry.jsx --bundle --minify --jsx=automatic --format=iife \
  --define:process.env.NODE_ENV='"production"' --outfile=bundle.js
node wrap.js
cp DailyLedger.html ../DailyLedger.html
```

**`wrap.js` includes the `<script src="today-sheet.js"></script>` tag before the bundle
— don't lose it when rebuilding.**

`entry.jsx` is the `localStorage` shim that stands in for Claude's `window.storage`:

```jsx
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";

const LS_PREFIX = "daily-ledger::";
window.storage = {
  async get(key) {
    const v = localStorage.getItem(LS_PREFIX + key);
    if (v === null) throw new Error("Key not found: " + key);
    return { key, value: v, shared: false };
  },
  async set(key, value) {
    localStorage.setItem(LS_PREFIX + key, value);
    return { key, value, shared: false };
  },
  async delete(key) {
    localStorage.removeItem(LS_PREFIX + key);
    return { key, deleted: true, shared: false };
  },
  async list(prefix = "") {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LS_PREFIX + prefix)) keys.push(k.slice(LS_PREFIX.length));
    }
    return { keys, prefix, shared: false };
  },
};

createRoot(document.getElementById("root")).render(React.createElement(App));
```

`wrap.js` bundles `bundle.js` into a single HTML shell with `<div id="root">`, escaping
any `</script>` sequences inside the bundle as `<\/script>` before inlining it into a
single `<script>` tag. Background `#EDE8DC` outside `#root`, switching to white for
`@media print`.

## Testing approach used so far

No formal test suite — verification has been done with **Playwright** driving the
bundled HTML headlessly, e.g.:

```js
const { chromium } = require("playwright");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("file:///path/to/DailyLedger.html");
// ...interact via page.fill / page.click / page.keyboard.press, assert via
// page.textContent('#root').then(t => t.includes(...))
// NOTE: assert against '#root', not 'body' — 'body' also contains the raw
// inlined bundle <script> source, which can contain matching string literals
// and produce false positives.
```

This has been used to confirm: syntax correctness (`esbuild` transform with no bundling
catches JSX errors fast), the add-team-member flow, the online+visit math against real
numbers, the keyboard shortcuts end-to-end, export→wipe→import backup round-tripping,
the Flabs auto-load/merge flow, and rendering an actual PDF via `page.pdf()` to eyeball
layout (`pdf2image` / `pip install pdf2image` to convert to PNG for visual review, since
no GUI is available).

Recommend keeping this pattern for future changes — cheap to write, catches real
regressions (e.g. the merge-on-reimport feature was verified against KD's actual
uploaded billing sheet, not just synthetic data).

## Known limitations / things KD has flagged as acceptable trade-offs

- Standalone HTML's data is per-browser/per-machine (localStorage), not portable without
  the manual export/import backup flow — by design, communicated to KD.
- Re-import matching breaks if an existing patient's amount changes between two exports
  of the same day (see merge logic above) — treated as an acceptable edge case.
- localStorage caps ~5MB — plenty for roughly a year+ of saved days, but if this becomes
  a long-term multi-computer tool, KD has been told the next real step is a small Go +
  SQLite backend (fits his usual stack) rather than pushing localStorage further.

## Who to ask

KD (Karmdip / Bani Joshi) runs Accurate Laboratory and DaYours (IT services). He works
comfortably in Go, is building this for his own lab's daily cash reconciliation, and
wants a genuinely keyboard-first, low-friction daily tool — optimize for that over
visual flourish when the two trade off.
