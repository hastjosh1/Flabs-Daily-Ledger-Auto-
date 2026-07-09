/**
 * server.js — tiny local HTTP server so the ledger's Alt+L can trigger a
 * fresh Flabs fetch on demand and merge it in immediately, without closing
 * or reopening DailyLedger.html.
 *
 * Listens on 127.0.0.1 only (not reachable from the network). Start it once
 * (e.g. via "Get Today Sheet.cmd", which now launches it in the background)
 * and leave it running; it stays alive until the console window is closed.
 */
const http = require("http");
const { fetchToday } = require("./fetch-lib");

const PORT = 8787;

// Guards against two Alt+L presses racing to launch Chrome on the same
// profile dir at once ("Opening in existing browser session" error) —
// concurrent requests just await the same in-flight fetch.
let inFlight = null;

function handleFetch(res) {
  if (!inFlight) {
    inFlight = fetchToday().finally(() => {
      inFlight = null;
    });
  }
  inFlight
    .then((result) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result.payload));
    })
    .catch((err) => {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String((err && err.message) || err) }));
    });
}

const server = http.createServer((req, res) => {
  // file:// pages send Origin: null — allow any origin since there are no
  // credentials involved and the server only accepts local connections anyway.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }
  if (req.url === "/fetch-today" && req.method === "GET") {
    return handleFetch(res);
  }
  if (req.url === "/ping") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }
  res.writeHead(404);
  res.end();
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.log(`Port ${PORT} already in use — a fetch server is probably already running. Exiting.`);
    process.exit(0);
  }
  throw err;
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Flabs live-fetch server running at http://127.0.0.1:${PORT}`);
  console.log("Leave this window open. The ledger's Alt+L uses it to pull a fresh sheet.");
  console.log("Close this window to stop it.");
});
