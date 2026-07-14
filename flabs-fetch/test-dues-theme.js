// Tests for: Dues tab, auto-add-on-save, search collection, manual due add,
// dark theme toggle + persistence. Data-driven from build/today-sheet.js.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");

const BUILD = "E:/DailyLedgerTools/build";
const LEDGER_DIR = "C:/Users/Accurate Lab/OneDrive/Desktop/DIALY LEDGER";
const URL = "file:///E:/DailyLedgerTools/build/DailyLedger.html";

let failures = 0;
function check(name, ok, extra = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`);
  if (!ok) failures++;
}

function localTodayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function ensureTodaySheet() {
  const xlsxFiles = fs
    .readdirSync(LEDGER_DIR)
    .filter((f) => /^flabs-\d{4}-\d{2}-\d{2}\.xlsx$/.test(f))
    .sort();
  const newest = xlsxFiles[xlsxFiles.length - 1];
  const wb0 = XLSX.read(fs.readFileSync(path.join(LEDGER_DIR, newest)), { type: "buffer" });
  const raw = XLSX.utils.sheet_to_json(wb0.Sheets[wb0.SheetNames[0]], { header: 1, defval: "" });
  // Inject a synthetic fully-due patient right after the header so the
  // auto-add-on-save path always has something to add, whatever today's
  // real data looks like. Column order mirrors the Flabs export.
  const dd = localTodayIso().split("-");
  raw.splice(1, 0, [
    `${dd[2]}-${dd[1]}-${dd[0]}`,
    "SYNTH DUE PATIENT",
    "Test package",
    "Dr. Synth",
    500, 0, 0, 500, 500, 0,
  ]);
  const ws = XLSX.utils.aoa_to_sheet(raw);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "data");
  const b64 = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }).toString("base64");
  const payload = { date: localTodayIso(), fileName: newest, fetchedAt: "test", b64 };
  fs.writeFileSync(
    path.join(BUILD, "today-sheet.js"),
    "window.__FLABS_TODAY__ = " + JSON.stringify(payload) + ";\n"
  );
  const header = raw[0].map((h) => String(h).trim().toLowerCase());
  const col = (n) => header.indexOf(n);
  return raw
    .slice(1)
    .filter(
      (r) =>
        String(r[col("patient info")] || "").trim() !== "" &&
        String(r[col("bill date")] || "").trim().toLowerCase() !== "total"
    )
    .map((r) => ({
      patient: String(r[col("patient info")]).trim(),
      paid: Number(String(r[col("paid")]).replace(/,/g, "")) || 0,
      due: Number(String(r[col("due")]).replace(/,/g, "")) || 0,
    }));
}

(async () => {
  const rows = ensureTodaySheet();
  const dueRows = rows.filter((r) => r.due > 0);
  console.log(`Sheet: ${rows.length} patients, ${dueRows.length} with due`);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForTimeout(2200);

  // ---- save the day -> due rows auto-added to register ----
  await page.keyboard.press("Control+s");
  // wait for the save toast specifically (other toasts — auto-backup — can
  // appear in the same window and replace it moments later)
  const sawSaveToast = await page
    .waitForFunction(
      () => document.querySelector("#root")?.textContent?.includes("Saved the accounting"),
      { timeout: 8000 }
    )
    .then(() => true)
    .catch(() => false);
  let body = await page.textContent("#root");
  check("save toast appears", sawSaveToast);
  if (dueRows.length > 0) {
    check(
      `save toast reports ${dueRows.length} due patient(s) added`,
      new RegExp(`${dueRows.length} due patients? added to the due list`).test(body)
    );
    check("nav badge shows pending count", (await page.locator(".ldg-nav-badge").textContent().catch(() => "")) === String(dueRows.length));
  } else {
    console.log("(sheet has no due rows — auto-add checks skipped)");
  }

  // ---- Dues tab via Alt+4 ----
  await page.keyboard.press("Alt+4");
  await page.waitForTimeout(400);
  body = await page.textContent("#root");
  check("dues tab opens (Pending dues card)", body.includes("Pending dues"));
  if (dueRows.length > 0) {
    check("first due patient listed", body.includes(dueRows[0].patient));
    // search filter
    await page.fill(".ldg-duesearch-box--wide input", dueRows[0].patient.split(/\s+/)[0]);
    await page.waitForTimeout(250);
    body = await page.textContent("#root");
    check("dues search filters list", body.includes(dueRows[0].patient));
    await page.fill(".ldg-duesearch-box--wide input", "zzz-no-such-patient");
    await page.waitForTimeout(250);
    body = await page.textContent("#root");
    check("dues search no-match message", body.includes("No pending due matches"));
    await page.fill(".ldg-duesearch-box--wide input", "");
    await page.waitForTimeout(200);
  }

  // ---- manual due add ----
  await page.fill('input[placeholder="Patient name"]', "MANUAL TEST PATIENT");
  await page.fill('input[placeholder="Doctor (optional)"]', "Dr. Test");
  await page.fill('.ldg-reg-manual input[type="number"]', "333");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  body = await page.textContent("#root");
  check("manual due added", body.includes("MANUAL TEST PATIENT"));

  // ---- collect from Dues tab jumps to Reconcile with prefilled row ----
  await page.fill(".ldg-duesearch-box--wide input", "MANUAL TEST");
  await page.waitForTimeout(250);
  await page.locator(".ldg-table button", { hasText: "Collect" }).first().click();
  await page.waitForTimeout(400);
  body = await page.textContent("#root");
  check("collect jumps to reconcile", body.includes("Old due payments collected today"));
  check("collected row prefilled with note", body.includes("MANUAL TEST PATIENT (due from"));

  // ---- dark theme toggle + persistence ----
  check("starts in light theme", (await page.locator(".ldg-root.is-dark").count()) === 0);
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(300);
  check("Alt+T switches to dark", (await page.locator(".ldg-root.is-dark").count()) === 1);
  const bodyBg = await page.evaluate(() => document.body.style.background);
  check("body background darkened", /20, 23, 22|#141716/i.test(bodyBg), bodyBg);
  await page.reload();
  await page.waitForTimeout(2000);
  check("dark theme persists after reload", (await page.locator(".ldg-root.is-dark").count()) === 1);
  // toggle back via the topbar button
  await page.locator(".ldg-theme-btn").click();
  await page.waitForTimeout(300);
  check("toggle button returns to light", (await page.locator(".ldg-root.is-dark").count()) === 0);

  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));

  // screenshots for visual review
  await page.keyboard.press("Alt+1");
  await page.waitForTimeout(300);
  await page.screenshot({ path: "shot-light.png", fullPage: false });
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "shot-dark.png", fullPage: false });
  console.log("Screenshots: shot-light.png / shot-dark.png");

  await browser.close();
  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((e) => {
  console.error("TEST CRASH:", e);
  process.exitCode = 1;
});
