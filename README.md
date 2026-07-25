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

## Always-on server (recommended for the lab PC)

Instead of double-clicking the file each day, run the **Daily Ledger server**. It:

- **Serves the ledger at a local URL** — `http://localhost:8787/` on the PC, or
  `http://<pc-ip>:8787/` from a phone/tablet on the same Wi-Fi. No file to open.
- **Auto-polls Flabs** every few minutes. When a **new patient** appears in today's
  export it's **merged into the open ledger automatically** (no Alt+L) and you get a
  **desktop notification**.
- **Auto-saves** the day's reconciliation a few seconds after each change.

One-time setup (installs Playwright + reads today's sheet the same way as before):

```bash
cd flabs-fetch
npm install
cp config.example.json config.json   # then edit ledgerDir / analysisUrl
```

Then:

- **Windows:** double-click **`Start Ledger Server.cmd`** (opens the browser for you).
  To have it start on login and run hidden in the background, double-click
  **`Install Autostart (Windows).cmd`** once.
- **macOS/Linux:** run **`./start-ledger-server.sh`**.

The first run opens a visible Chrome window so you can log into Flabs once; the session
is remembered in `flabs-fetch/chrome-profile/` afterwards.

Tuning (in `flabs-fetch/config.json`): `port` (default 8787), `pollMs` (poll interval in
ms, default 180000 = 3 min), `autoPoll` (set `false` to disable background polling).

> **Data note:** the served version (`http://localhost:8787/`) is a *different browser
> origin* than the old `file://` page, so its saved history/dues start empty. On a fresh
> lab PC that's expected. To carry old data over, use **Export backup** in History on the
> old page and **Import** it on the served one.

## Repo layout

| Path | What it is |
|---|---|
| `DailyLedger.jsx` | Source of truth — a plain React component (default export `App`). |
| `DailyLedger.html` | Pre-built standalone bundle of the same code (esbuild + a `localStorage`-backed `window.storage` shim). Double-click to run. |
| `build/` | The build scripts (`entry.jsx`, `wrap.js`) used to regenerate `DailyLedger.html` from `DailyLedger.jsx`. See "Rebuilding" in CLAUDE.md. |
| `flabs-fetch/` | Optional Playwright automation that downloads today's billing Excel from a Flabs-style LIS export page and feeds it into the ledger automatically. Not needed to use the app itself. |
| `Get Today Sheet.cmd` | Windows launcher: runs the fetch, then opens the ledger with today's data pre-loaded. |
| `CLAUDE.md` | Deep-dive doc on the data model, business logic, and gotchas — written for future dev sessions (human or AI). Read this before changing the totals/reconciliation logic. |

## One-shot fetch (the old way, still works)

If you don't want the always-on server, `Get Today Sheet.cmd` (Windows) or
`./get-today-sheet.sh` (Mac) does a single fetch and opens the file-based ledger.
The first run opens a visible Chrome window — log in once; the session is then
remembered in `flabs-fetch/chrome-profile/` (gitignored, machine-local, never commit
it — it holds your live login session).

Either path writes:
- `flabs-YYYY-MM-DD.xlsx` — the raw export
- `today-sheet.js` — a small script the ledger loads on open to **auto-import today's
  sheet** (only if it's actually dated today; a stale file is never loaded silently).

In an open ledger, **`Alt+L`** always pulls a brand-new export from the LIS on the spot
and merges it in — new patients appended, existing assignments untouched. With the
always-on server this also happens automatically as patients arrive.

Both of those are gitignored too — they contain real patient/billing data and must
never be committed or made public.

## Security / privacy notes

- `flabs-fetch/chrome-profile/` = a live logged-in browser session. Treat it like a
  password.
- `*.xlsx` and `today-sheet.js` = real patient names and billing amounts. Never commit,
  never share this repo with those files included.
- The ledger's own saved data lives in the browser's `localStorage` (standalone HTML)
  or Claude's per-account `window.storage` (artifact version) — neither is in this repo.
- The always-on server binds `0.0.0.0` so the ledger URL works from other devices on
  the **same LAN**. There are no passwords in it, but it does serve today's patient
  data to anyone on that network — only run it on a **trusted lab network**, not open
  Wi-Fi. Set `port`/`autoPoll` in `config.json` to change or disable this.

## Development

No test suite; verification has been done with Playwright driving the bundled HTML
headlessly (see `flabs-fetch/test-autoload.js` for an example, and the "Testing
approach" section of CLAUDE.md).
