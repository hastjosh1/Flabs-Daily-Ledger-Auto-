# Daily Ledger

Lab billing & cash-reconciliation app: import a daily billing sheet, assign who
collected each payment, reconcile due collections and expenses, and produce a
day-book style net-accounting summary plus a printable PDF report.

Built originally for a single-lab workflow (see [CLAUDE.md](CLAUDE.md) for the full
business-logic writeup), but the app itself has no lab-specific logic hardcoded —
only the optional Flabs auto-fetch integration is lab-software-specific.

## Quick start (just use the app)

Open **[DailyLedger.html](DailyLedger.html)** in a browser. No install, no server —
it's a single self-contained file. Data is saved to that browser's local storage.

## Repo layout

| Path | What it is |
|---|---|
| `DailyLedger.jsx` | Source of truth — a plain React component (default export `App`). |
| `DailyLedger.html` | Pre-built standalone bundle of the same code (esbuild + a `localStorage`-backed `window.storage` shim). Double-click to run. |
| `build/` | The build scripts (`entry.jsx`, `wrap.js`) used to regenerate `DailyLedger.html` from `DailyLedger.jsx`. See "Rebuilding" in CLAUDE.md. |
| `flabs-fetch/` | Optional Playwright automation that downloads today's billing Excel from a Flabs-style LIS export page and feeds it into the ledger automatically. Not needed to use the app itself. |
| `Get Today Sheet.cmd` | Windows launcher: runs the fetch, then opens the ledger with today's data pre-loaded. |
| `CLAUDE.md` | Deep-dive doc on the data model, business logic, and gotchas — written for future dev sessions (human or AI). Read this before changing the totals/reconciliation logic. |

## Using the Flabs auto-fetch (optional)

This is only useful if your lab uses a Flabs-like LIS with a `finance/analysis`
export page you can already log into manually.

```bash
cd flabs-fetch
npm install
cp config.example.json config.json   # then edit ledgerDir / analysisUrl
```

Run `Get Today Sheet.cmd` (or `node fetch-today.js` directly). The first run opens a
visible Chrome window — log in once; the session is then remembered in
`flabs-fetch/chrome-profile/` (gitignored, machine-local, never commit it — it holds
your live login session).

This writes:
- `flabs-YYYY-MM-DD.xlsx` — the raw export
- `today-sheet.js` — a small script the ledger loads on open to **auto-import today's
  sheet** (only if it's actually dated today; a stale file is never loaded silently).

The launcher also starts a small localhost-only server (`flabs-fetch/server.js`,
port 8787). While it runs, pressing **`Alt+L`** in the open ledger pulls a **brand-new
export from the LIS on the spot** and merges it in — new patients appended, existing
assignments untouched, no reload needed. If the server isn't running, `Alt+L` falls
back to re-loading the last fetched sheet.

Both of those are gitignored too — they contain real patient/billing data and must
never be committed or made public.

## Security / privacy notes

- `flabs-fetch/chrome-profile/` = a live logged-in browser session. Treat it like a
  password.
- `*.xlsx` and `today-sheet.js` = real patient names and billing amounts. Never commit,
  never share this repo with those files included.
- The ledger's own saved data lives in the browser's `localStorage` (standalone HTML)
  or Claude's per-account `window.storage` (artifact version) — neither is in this repo.

## Development

No test suite; verification has been done with Playwright driving the bundled HTML
headlessly (see `flabs-fetch/test-autoload.js` for an example, and the "Testing
approach" section of CLAUDE.md).
