/**
 * server.js — the always-on "sleeping server" for the Daily Ledger.
 *
 * It does three jobs, all on one local HTTP port:
 *   1. SERVES the ledger UI itself at  http://<this-pc>:8787/  so you (or any
 *      device on the same LAN) can open the ledger from a browser URL instead
 *      of a file. Data still lives in that browser's localStorage.
 *   2. AUTO-POLLS Flabs every few minutes. When a NEW patient appears in
 *      today's export it pushes the fresh sheet to every open ledger tab over
 *      Server-Sent Events (/events); the tab merges it in automatically and
 *      shows a desktop notification. No Alt+L needed.
 *   3. Keeps the old on-demand endpoints: /fetch-today (Alt+L refresh) and
 *      /backup (weekly auto-backup writes into ../backups/).
 *
 * Binds to 0.0.0.0 so the local URL also works from a phone/tablet on the same
 * network. There are no credentials here and the data is already on the LAN's
 * lab PC; keep this machine on a trusted network.
 *
 * Config (config.json): port (default 8787), pollMs (default 180000 = 3 min),
 * autoPoll (default true). Set pollMs to 0 or autoPoll to false to disable the
 * background polling and use it purely as an on-demand + static server.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");
const { fetchToday, LEDGER_DIR, config } = require("./fetch-lib");

const PORT = Number(config.port) || 8787;
const POLL_MS = config.pollMs === undefined ? 3 * 60 * 1000 : Number(config.pollMs);
const AUTO_POLL = config.autoPoll !== false && POLL_MS > 0;

// Guards against two fetches racing to launch Chrome on the same profile dir at
// once — concurrent callers (a manual Alt+L plus the poll timer) await the same
// in-flight fetch instead of starting a second Chrome.
let inFlight = null;
function sharedFetch() {
  if (!inFlight) {
    inFlight = fetchToday().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

/* ----------------------------- SSE plumbing ---------------------------- */
// Every open ledger tab holds one long-lived GET /events connection.
const clients = new Set();

function broadcast(event, dataObj) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(dataObj)}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch (e) {
      clients.delete(res);
    }
  }
}

/* --------------------- new-patient detection (poll) -------------------- */
// The ledger does the real column-aware merge; here we only need to know
// whether a NEW patient showed up since the last poll, and their names (for
// the notification). We read the patient-name column out of the xlsx and diff
// it as a multiset so two same-named patients in one day both count.
function patientNamesFromB64(b64) {
  try {
    const wb = XLSX.read(Buffer.from(b64, "base64"), { type: "buffer" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: false });
    if (!rows.length) return [];
    const header = rows[0].map((h) => String(h || "").toLowerCase());
    let nameCol = header.findIndex((h) => h.includes("patient"));
    if (nameCol < 0) nameCol = header.findIndex((h) => h.includes("name"));
    if (nameCol < 0) return [];
    const names = [];
    for (let i = 1; i < rows.length; i++) {
      const v = String((rows[i] || [])[nameCol] || "").trim();
      if (!v || v.toLowerCase() === "total") continue;
      names.push(v);
    }
    return names;
  } catch (e) {
    return [];
  }
}

function diffNew(curr, prev) {
  const counts = new Map();
  for (const n of prev) {
    const k = n.toLowerCase();
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const added = [];
  for (const n of curr) {
    const k = n.toLowerCase();
    const c = counts.get(k) || 0;
    if (c > 0) counts.set(k, c - 1);
    else added.push(n);
  }
  return added;
}

let lastNames = null; // null until the first successful poll establishes a baseline
let latestPayload = null;

async function poll() {
  try {
    const { payload } = await sharedFetch();
    latestPayload = payload;
    const names = patientNamesFromB64(payload.b64);
    if (lastNames === null) {
      // First run: seed the baseline silently so we don't "notify" every
      // patient already on the sheet when the server starts.
      lastNames = names;
      console.log(`Baseline set: ${names.length} patient(s) on today's sheet.`);
      return;
    }
    const added = diffNew(names, lastNames);
    lastNames = names;
    if (added.length) {
      console.log(`New patient(s): ${added.join(", ")} — pushing to open ledgers.`);
      broadcast("new-patients", { names: added, count: added.length, payload });
    }
  } catch (e) {
    // Session expired mid-day, network blip, etc. Stay quiet and retry next tick.
    console.log(`Poll skipped: ${(e && e.message) || e}`);
  }
}

/* ----------------------------- static files --------------------------- */
const STATIC = {
  "/": { file: "DailyLedger.html", type: "text/html; charset=utf-8" },
  "/DailyLedger.html": { file: "DailyLedger.html", type: "text/html; charset=utf-8" },
  "/today-sheet.js": { file: "today-sheet.js", type: "application/javascript; charset=utf-8" },
};

function serveStatic(entry, res) {
  const full = path.join(LEDGER_DIR, entry.file);
  fs.readFile(full, (err, buf) => {
    if (err) {
      // today-sheet.js legitimately may not exist yet (no fetch done today).
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end(entry.file === "today-sheet.js" ? "// no sheet yet\n" : "Not found");
    }
    res.writeHead(200, { "Content-Type": entry.type });
    res.end(buf);
  });
}

/* -------------------------------- server ------------------------------ */
const server = http.createServer((req, res) => {
  // file:// pages send Origin: null — allow any origin since there are no
  // credentials involved and this only serves local/LAN connections.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = req.url.split("?")[0];

  // ---- live updates stream (SSE) ----
  if (url === "/events" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, autoPoll: AUTO_POLL })}\n\n`);
    clients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch (e) {}
    }, 25000);
    req.on("close", () => {
      clearInterval(keepAlive);
      clients.delete(res);
    });
    return;
  }

  // ---- latest fetched sheet (for a tab that just connected) ----
  if (url === "/latest" && req.method === "GET") {
    res.writeHead(latestPayload ? 200 : 204, { "Content-Type": "application/json" });
    return res.end(latestPayload ? JSON.stringify(latestPayload) : "");
  }

  // ---- on-demand fresh fetch (ledger's Alt+L) ----
  if (url === "/fetch-today" && req.method === "GET") {
    sharedFetch()
      .then((result) => {
        latestPayload = result.payload;
        // keep the poll baseline current so a manual pull doesn't cause the
        // next poll to re-announce everything as "new".
        lastNames = patientNamesFromB64(result.payload.b64);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result.payload));
      })
      .catch((err) => {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String((err && err.message) || err) }));
      });
    return;
  }

  // ---- weekly auto-backup POST ----
  if (url === "/backup" && req.method === "POST") {
    let body = "";
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 50e6) req.destroy(); // sanity cap
      else body += c;
    });
    req.on("end", () => {
      try {
        JSON.parse(body); // validate it's real JSON before writing
        const dir = path.join(LEDGER_DIR, "backups");
        fs.mkdirSync(dir, { recursive: true });
        const file = `daily-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
        fs.writeFileSync(path.join(dir, file), body);
        console.log(`Backup written: backups/${file} (${(body.length / 1024).toFixed(0)} KB)`);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, file }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String((e && e.message) || e) }));
      }
    });
    return;
  }

  if (url === "/ping") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }

  // ---- static ledger UI ----
  if (req.method === "GET" && STATIC[url]) {
    return serveStatic(STATIC[url], res);
  }

  res.writeHead(404);
  res.end();
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.log(`Port ${PORT} already in use — a ledger server is probably already running. Exiting.`);
    process.exit(0);
  }
  throw err;
});

function start() {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Daily Ledger server running:`);
    console.log(`  On this PC:      http://localhost:${PORT}/`);
    console.log(`  On the network:  http://<this-pc-ip>:${PORT}/  (same Wi-Fi/LAN)`);
    if (AUTO_POLL) {
      console.log(`Auto-polling Flabs every ${Math.round(POLL_MS / 1000)}s for new patients.`);
      poll(); // seed baseline right away
      setInterval(poll, POLL_MS);
    } else {
      console.log("Auto-poll disabled (config.autoPoll=false or pollMs=0). On-demand only.");
    }
    console.log("Leave this running. Close the window / stop the service to turn it off.");
  });
}

// Only boot when run directly (node server.js). Requiring it (tests) just
// exposes the helpers below without launching Chrome or binding the port.
if (require.main === module) {
  start();
}

module.exports = { server, start, patientNamesFromB64, diffNew, broadcast };
