// Verify the built DailyLedger.html auto-loads today-sheet.js correctly.
//
// Data-driven: expected patient counts / totals are computed from the actual
// sheet files, so the test works on any day with any data.
// Prerequisites:
//   - E:/DailyLedgerTools/build/today-sheet.js exists and is dated today
//     (regenerate from the latest xlsx if needed)
//   - If server.js is running, the Alt+L merge test does a REAL live fetch.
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

// Parse a today-sheet.js file back into { payload, rows: [{patient, paid}] }.
function parseSheetJs(file) {
  const src = fs.readFileSync(file, "utf8");
  const payload = JSON.parse(src.slice(src.indexOf("{"), src.lastIndexOf("}") + 1));
  const wb = XLSX.read(Buffer.from(payload.b64, "base64"), { type: "buffer" });
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  const header = raw[0].map((h) => String(h).trim().toLowerCase());
  const pi = header.indexOf("patient info");
  const paidI = header.indexOf("paid");
  const dateI = header.indexOf("bill date");
  const rows = raw
    .slice(1)
    .filter((r) => String(r[pi] || "").trim() !== "" && String(r[dateI] || "").trim().toLowerCase() !== "total")
    .map((r) => ({ patient: String(r[pi]).trim(), paid: Number(String(r[paidI]).replace(/,/g, "")) || 0 }));
  return { payload, rows };
}

(async () => {
  const cached = parseSheetJs(path.join(BUILD, "today-sheet.js"));
  const N = cached.rows.length;
  console.log(`Cached sheet: ${N} patients, dated ${cached.payload.date}`);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  // ---- Test 1: auto-load on open ----
  await page.goto(URL);
  await page.waitForTimeout(1500);
  let body = await page.textContent("#root");
  check(`auto-load: ${N} patients pill`, body.includes(`${N} patients`));
  check("auto-load: first patient name present", body.includes(cached.rows[0].patient));
  check("auto-load: loaded toast", new RegExp(`Loaded ${N} patients from`).test(body));
  check("no page errors", errors.length === 0, errors.join(" | "));

  // ---- Test 2: Alt+L merge keeps assignments ----
  // Add a staff member first so a receiver can be assigned.
  await page.fill('input[placeholder="Add team member name"]', "Suresh");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const firstSelect = page.locator(".ldg-table select").first();
  await firstSelect.selectOption({ label: "Suresh" });
  await page.keyboard.press("Alt+l");
  // Alt+L does a REAL live fetch if server.js is running (~15s), or falls
  // back to the cached sheet instantly — wait for the merge toast either way.
  await page
    .waitForFunction(
      () => document.querySelector("#root")?.textContent?.includes("existing assignments kept"),
      { timeout: 60000 }
    )
    .catch(() => {});
  body = await page.textContent("#root");
  check("merge: toast says assignments kept", body.includes("existing assignments kept"));
  // Row order can change after a live merge (new patients first), so don't
  // assume Suresh is still the first select — count selects with his value.
  const sureshCount = await page.$$eval(".ldg-table select", (els) =>
    els.filter((el) => el.value === "Suresh").length
  );
  check("merge: exactly one row still assigned to Suresh", sureshCount === 1, `count=${sureshCount}`);
  check("merge: patients pill present", /\d+ patients/.test(body));

  // ---- Test 2b: totals on the Reconcile screen match the merged sheet ----
  // After a live fetch, the ledger-folder today-sheet.js is the merged data's
  // source of truth; if no live fetch happened it still matches the cached one.
  const current = fs.existsSync(path.join(LEDGER_DIR, "today-sheet.js"))
    ? parseSheetJs(path.join(LEDGER_DIR, "today-sheet.js"))
    : cached;
  const merged = current.payload.date === cached.payload.date ? current : cached;
  const expectedPaid = merged.rows.reduce((s, r) => s + r.paid, 0);
  const expectedPaidStr = expectedPaid.toLocaleString("en-IN");
  await page.keyboard.press("Alt+Enter");
  await page.waitForTimeout(500);
  body = await page.textContent("#root");
  check(
    `reconcile: total paid ${expectedPaidStr} visible`,
    body.includes(expectedPaidStr),
    "sum of Paid col"
  );

  await browser.close();

  // ---- Test 3: without today-sheet.js the app behaves as before ----
  fs.renameSync(`${BUILD}/today-sheet.js`, `${BUILD}/today-sheet.js.bak`);
  const b2 = await chromium.launch({ channel: "chrome", headless: true });
  const p2 = await b2.newPage();
  const errors2 = [];
  p2.on("pageerror", (e) => errors2.push(String(e)));
  await p2.goto(URL);
  await p2.waitForTimeout(1200);
  const body2 = await p2.textContent("#root");
  check("no-file: dropzone shown", body2.includes("Bring in today's billing sheet"));
  check("no-file: no cached-sheet button", !body2.includes("Load Flabs sheet from"));
  check("no-file: live-fetch button offered", body2.includes("Fetch latest from Flabs"));
  check("no-file: no page errors", errors2.length === 0, errors2.join(" | "));
  await b2.close();
  fs.renameSync(`${BUILD}/today-sheet.js.bak`, `${BUILD}/today-sheet.js`);

  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((e) => {
  console.error("TEST CRASH:", e);
  process.exitCode = 1;
});
