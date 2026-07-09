/**
 * fetch-today.js — one-shot CLI: download today's billing Excel from the LIS
 * into your Daily Ledger folder. Used by "Get Today Sheet.cmd".
 *
 * Setup: see fetch-lib.js (config.json) — the shared logic lives there.
 *
 * Uses a persistent Chrome profile (./chrome-profile) so you only need to
 * log in ONCE. If the session expires, the script pauses on the login page —
 * just log in and it continues automatically.
 */
const fs = require("fs");
const { fetchToday } = require("./fetch-lib");

console.log("Opening Chrome (automation profile)...");
console.log("Going to the analysis/export page...");
console.log("");
console.log("If the browser shows a LOGIN page, please log in now.");
console.log("(Only needed once — the session is remembered.)");
console.log("Waiting for the billing table to load...");

fetchToday()
  .then(({ payload, outPath }) => {
    const size = fs.statSync(outPath).size;
    console.log("");
    console.log(`DONE  ->  ${outPath}  (${(size / 1024).toFixed(1)} KB)`);
    console.log("Wrote today-sheet.js — the ledger will load it automatically.");
  })
  .catch((err) => {
    console.error("");
    console.error("FAILED:", err.message);
    console.error("If the page looked different from a normal run, check what changed on screen.");
    process.exitCode = 1;
  });
