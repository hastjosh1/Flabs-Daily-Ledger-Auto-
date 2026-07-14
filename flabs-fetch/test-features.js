// Tests for: staff colors, Due marking, due register, split payments,
// weekly auto-backup. Data-driven from build/today-sheet.js — works any day.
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
const fmt = (n) => n.toLocaleString("en-IN");

function localTodayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Ensure build/today-sheet.js exists and is dated TODAY (so the app's
// stale-date guard lets auto-load fire). Rebuild it from the newest real
// flabs-*.xlsx in the ledger folder, stamped with today's date.
function ensureTodaySheet() {
  const xlsxFiles = fs
    .readdirSync(LEDGER_DIR)
    .filter((f) => /^flabs-\d{4}-\d{2}-\d{2}\.xlsx$/.test(f))
    .sort();
  if (!xlsxFiles.length) throw new Error("No flabs-*.xlsx found in ledger folder to build a test sheet.");
  const newest = xlsxFiles[xlsxFiles.length - 1];
  const b64 = fs.readFileSync(path.join(LEDGER_DIR, newest)).toString("base64");
  const payload = {
    date: localTodayIso(),
    fileName: newest,
    fetchedAt: "test",
    b64,
  };
  fs.writeFileSync(
    path.join(BUILD, "today-sheet.js"),
    "window.__FLABS_TODAY__ = " + JSON.stringify(payload) + ";\n"
  );
  console.log(`Test sheet: ${newest} stamped ${payload.date}`);
}

function parseSheetJs(file) {
  const src = fs.readFileSync(file, "utf8");
  const payload = JSON.parse(src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1));
  const wb = XLSX.read(Buffer.from(payload.b64, "base64"), { type: "buffer" });
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  const header = raw[0].map((h) => String(h).trim().toLowerCase());
  const col = (n) => header.indexOf(n);
  const rows = raw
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
  return { payload, rows };
}

(async () => {
  ensureTodaySheet();
  const { rows } = parseSheetJs(path.join(BUILD, "today-sheet.js"));
  const paidSum = rows.reduce((s, r) => s + r.paid, 0);
  const dueOnlyRows = rows.filter((r) => r.paid <= 0 && r.due > 0);
  // Selects only render on rows with paid > 0 — select index N == paidRows[N].
  const paidRows = rows.filter((r) => r.paid > 0);
  if (paidRows.length < 3) {
    console.log("Need at least 3 paid rows in the sheet to run this test.");
    process.exit(1);
  }
  const firstPaid = paidRows[0];
  console.log(
    `Sheet: ${rows.length} patients, paid sum ${paidSum}, ${dueOnlyRows.length} due-only rows`
  );

  const backupsDir = path.join(LEDGER_DIR, "backups");
  const backupFile = path.join(
    backupsDir,
    `daily-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`
  );
  if (fs.existsSync(backupFile)) fs.unlinkSync(backupFile);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForTimeout(2500);

  // ---- auto Due pill on due-only rows ----
  const duePills = await page.locator(".ldg-due-pill").count();
  check("due-only rows show red Due pill", duePills === dueOnlyRows.length,
    `pills=${duePills} expected=${dueOnlyRows.length}`);

  // ---- staff colors ----
  await page.fill('input[placeholder="Add team member name"]', "Suresh");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  await page.fill('input[placeholder="Add team member name"]', "Ramesh");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  const selects = page.locator(".ldg-table select");
  await selects.nth(0).selectOption({ label: "Suresh" });
  await selects.nth(1).selectOption({ label: "Ramesh" });
  const style0 = await selects.nth(0).getAttribute("style");
  const style1 = await selects.nth(1).getAttribute("style");
  check("staff select gets inline color style", !!style0 && style0.includes("border-color"), style0 || "none");
  check("two staff members get different colors", style0 !== style1);

  // ---- Online select is green ----
  await selects.nth(2).selectOption({ label: "Online" });
  const styleOnline = await selects.nth(2).getAttribute("style");
  check("online select styled green", !!styleOnline && /22, 163, 74|16A34A/i.test(styleOnline), styleOnline || "none");

  // ---- split payment: first select (Suresh) gets an online part ----
  const splitAmt = Math.min(100, firstPaid.paid);
  await page.fill(".ldg-split-input", String(splitAmt));
  await page.keyboard.press("Alt+Enter"); // go to reconcile
  await page.waitForTimeout(500);
  let body = await page.textContent("#root");
  // Online total figure should now include the split amount (online row rPaid + split)
  const expectedOnline = paidRows[2].paid + splitAmt;
  check(
    `online total includes split (${fmt(expectedOnline)})`,
    body.includes(fmt(expectedOnline)),
    `expected to find ${fmt(expectedOnline)}`
  );
  // Suresh's cash = firstPaid.paid − split
  check(
    `receiver cash reduced by split (${fmt(firstPaid.paid - splitAmt)})`,
    body.includes(fmt(firstPaid.paid - splitAmt))
  );

  // ---- mark as DUE: collected excludes it ----
  await page.keyboard.press("Alt+1");
  await page.waitForTimeout(300);
  await selects.nth(1).selectOption({ label: "Due — not actually paid" });
  await page.waitForTimeout(200);
  const secondPaid = paidRows[1].paid;
  await page.keyboard.press("Alt+Enter");
  await page.waitForTimeout(400);
  body = await page.textContent("#root");
  check("marked-due banner appears", body.includes("marked DUE"));
  check(
    `collected excludes marked-due row (${fmt(paidSum - secondPaid)})`,
    body.includes(fmt(paidSum - secondPaid)),
    `paid sum ${fmt(paidSum)} minus ${fmt(secondPaid)}`
  );

  // ---- due register: add from list, collect in reconcile ----
  await page.keyboard.press("Alt+1");
  await page.waitForTimeout(300);
  const regBtns = page.locator(".ldg-regbtn");
  const regBtnCount = await regBtns.count();
  check("register buttons offered on due rows", regBtnCount > 0, `count=${regBtnCount}`);
  if (regBtnCount > 0) {
    await regBtns.first().click();
    await page.waitForTimeout(300);
    check("row shows 'in due register' tag", (await page.locator(".ldg-reg-tag").count()) > 0);
    await page.keyboard.press("Alt+Enter");
    await page.waitForTimeout(400);
    // Reconcile now offers a SEARCH box over the register (no auto-listed panel)
    check("due search box visible", (await page.locator(".ldg-duesearch").count()) === 1);
    // The clicked "+ due register" was the FIRST such button in row order —
    // either a due>0 row or the row we marked DUE (paidRows[1]).
    const regRow = rows.find((r) => r.due > 0 || r.patient === paidRows[1].patient);
    const searchWord = regRow.patient.split(/\s+/)[0];
    await page.fill(".ldg-duesearch input", searchWord);
    await page.waitForTimeout(300);
    check("search shows a match", (await page.locator(".ldg-duesearch-item").count()) > 0);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    body = await page.textContent("#root");
    check("collect adds a due-collection row (note prefilled)", body.includes("due from"));
    check(
      "search box gone once no pending dues remain",
      (await page.locator(".ldg-duesearch").count()) === 0
    );
    const dueAmtInput = await page.locator("[data-due-note]").count();
    check("due row editable", dueAmtInput > 0);
  }

  // ---- weekly auto-backup written via server ----
  // Backup is delayed ~4s after load (so it doesn't stomp the load toast),
  // then a server round-trip — poll up to 10s for the file to appear.
  for (let i = 0; i < 20 && !fs.existsSync(backupFile); i++) await page.waitForTimeout(500);
  check("auto-backup file written to backups folder", fs.existsSync(backupFile), backupFile);

  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
  await browser.close();

  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((e) => {
  console.error("TEST CRASH:", e);
  process.exitCode = 1;
});
