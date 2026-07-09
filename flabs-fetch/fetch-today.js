/**
 * fetch-today.js — download today's billing Excel from a Flabs-style LIS
 * "finance/analysis" export page into your Daily Ledger folder.
 *
 * Setup: copy config.example.json to config.json and edit ledgerDir /
 * analysisUrl for your own machine and lab software.
 *
 * Uses a persistent Chrome profile (./chrome-profile, gitignored) so you only
 * need to log in ONCE. If the session expires, the script pauses on the
 * login page — just log in and it continues automatically.
 */
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const CONFIG_PATH = path.join(__dirname, "config.json");
if (!fs.existsSync(CONFIG_PATH)) {
  console.error(`Missing config.json. Copy config.example.json to config.json and edit it first.`);
  process.exit(1);
}
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const LEDGER_DIR = config.ledgerDir;
const ANALYSIS_URL = config.analysisUrl;
const PROFILE_DIR = path.join(__dirname, "chrome-profile");

function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

(async () => {
  console.log("Opening Chrome (automation profile)...");
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: "chrome",
    headless: false,
    viewport: { width: 1400, height: 900 },
    acceptDownloads: true,
  });
  try {
    await run(ctx);
  } finally {
    await ctx.close().catch(() => {});
  }
})().catch((err) => {
  console.error("");
  console.error("FAILED:", err.message);
  console.error("If the page looked different from a normal run, check what changed on screen.");
  process.exitCode = 1;
});

async function run(ctx) {
  const page = ctx.pages()[0] || (await ctx.newPage());

  console.log("Going to the analysis/export page...");
  await page.goto(ANALYSIS_URL, { waitUntil: "domcontentloaded" });

  // Many of these LIS apps are SPAs: the login screen can appear at the SAME
  // url as the target page. So we don't trust the URL — we just wait (up to
  // 5 min) until the Exports button of the analysis page is visible. If the
  // login form is shown instead, the user logs in and the button appears
  // afterwards.
  console.log("");
  console.log("If the browser shows a LOGIN page, please log in now.");
  console.log("(Only needed once — the session is remembered.)");
  console.log("Waiting for the billing table to load...");
  const exportsBtn = page
    .locator("button, [role=button]")
    .filter({ hasText: /export/i })
    .first();
  try {
    await exportsBtn.waitFor({ state: "visible", timeout: 5 * 60 * 1000 });
  } catch (e) {
    // Maybe login landed on a dashboard instead of our page — one retry.
    await page.goto(ANALYSIS_URL, { waitUntil: "domcontentloaded" });
    await exportsBtn.waitFor({ state: "visible", timeout: 60 * 1000 });
  }
  // Give the table data a moment to finish loading after the button appears.
  await page.waitForLoadState("networkidle", { timeout: 30 * 1000 }).catch(() => {});

  console.log("Clicking Exports -> Excel...");
  await exportsBtn.click();
  const excelItem = page
    .locator("li, [role=menuitem], button, a, div")
    .filter({ hasText: /^\s*Excel\s*$/i })
    .last();
  await excelItem.waitFor({ state: "visible", timeout: 15 * 1000 });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60 * 1000 }),
    excelItem.click(),
  ]);

  const outName = `flabs-${todayIso()}.xlsx`;
  const outPath = path.join(LEDGER_DIR, outName);
  await download.saveAs(outPath);

  const size = fs.statSync(outPath).size;
  console.log("");
  console.log(`DONE  ->  ${outPath}  (${(size / 1024).toFixed(1)} KB)`);

  // Also write today-sheet.js so DailyLedger.html auto-loads this sheet on open.
  const payload = {
    date: todayIso(),
    fileName: outName,
    fetchedAt: new Date().toLocaleString("en-IN", {
      day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true,
    }),
    b64: fs.readFileSync(outPath).toString("base64"),
  };
  fs.writeFileSync(
    path.join(LEDGER_DIR, "today-sheet.js"),
    "window.__FLABS_TODAY__ = " + JSON.stringify(payload) + ";\n"
  );
  console.log("Wrote today-sheet.js — the ledger will load it automatically.");
}
