/**
 * Shared Flabs export logic, used by both fetch-today.js (CLI, one-shot) and
 * server.js (HTTP endpoint for the ledger's live Alt+L refresh).
 *
 * Setup: copy config.example.json to config.json and edit ledgerDir /
 * analysisUrl for your own machine and lab software.
 */
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const CONFIG_PATH = path.join(__dirname, "config.json");
if (!fs.existsSync(CONFIG_PATH)) {
  console.error("Missing config.json. Copy config.example.json to config.json and edit it first.");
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

// Downloads today's sheet, writes both the .xlsx and today-sheet.js, and
// returns the same payload shape the ledger expects: { date, fileName, fetchedAt, b64 }.
//
// Headless-first: normally no window appears at all. If the saved session has
// expired, the Exports button never shows up headlessly (the login page is
// there instead) — so we retry once with a VISIBLE window and a long timeout,
// letting the user log in.
async function fetchToday() {
  try {
    return await attempt({ headless: true, exportsTimeoutMs: 30 * 1000 });
  } catch (e) {
    console.log("Headless fetch didn't reach the export page (session expired?) — opening a visible window for login...");
    return await attempt({ headless: false, exportsTimeoutMs: 5 * 60 * 1000 });
  }
}

async function attempt({ headless, exportsTimeoutMs }) {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: "chrome",
    headless,
    viewport: { width: 1400, height: 900 },
    acceptDownloads: true,
  });
  try {
    return await run(ctx, exportsTimeoutMs);
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function run(ctx, exportsTimeoutMs) {
  const page = ctx.pages()[0] || (await ctx.newPage());

  await page.goto(ANALYSIS_URL, { waitUntil: "domcontentloaded" });

  // Many of these LIS apps are SPAs: the login screen can appear at the SAME
  // url as the target page. So we don't trust the URL — we just wait (up to
  // 5 min) until the Exports button of the analysis page is visible. If the
  // login form is shown instead, the user logs in and the button appears
  // afterwards.
  const exportsBtn = page
    .locator("button, [role=button]")
    .filter({ hasText: /export/i })
    .first();
  try {
    await exportsBtn.waitFor({ state: "visible", timeout: exportsTimeoutMs });
  } catch (e) {
    // Maybe login landed on a dashboard instead of our page — one retry.
    await page.goto(ANALYSIS_URL, { waitUntil: "domcontentloaded" });
    await exportsBtn.waitFor({ state: "visible", timeout: 60 * 1000 });
  }
  // Give the table data a moment to finish loading after the button appears.
  await page.waitForLoadState("networkidle", { timeout: 30 * 1000 }).catch(() => {});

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

  return { payload, outPath };
}

module.exports = { fetchToday, todayIso, LEDGER_DIR, ANALYSIS_URL, config };
