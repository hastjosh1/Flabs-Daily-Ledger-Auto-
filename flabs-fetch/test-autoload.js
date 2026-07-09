// Verify the rebuilt DailyLedger.html auto-loads today-sheet.js correctly.
const { chromium } = require("playwright");
const fs = require("fs");

const BUILD = "E:/DailyLedgerTools/build";
const URL = "file:///E:/DailyLedgerTools/build/DailyLedger.html";

let failures = 0;
function check(name, ok, extra = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`);
  if (!ok) failures++;
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  // ---- Test 1: auto-load on open ----
  await page.goto(URL);
  await page.waitForTimeout(1500);
  let body = await page.textContent("#root");
  check("auto-load: 16 patients pill", body.includes("16 patients"));
  check("auto-load: patient name present", body.includes("KAJBANU ILIYAS PALIZA"));
  check("auto-load: loaded toast", /Loaded 16 patients from flabs-2026-07-08\.xlsx/.test(body));
  check("no page errors", errors.length === 0, errors.join(" | "));

  // ---- Test 2: Alt+L merge keeps assignments ----
  // Add a staff member first so a receiver can be assigned.
  await page.fill('input[placeholder="Add team member name"]', "Suresh");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const firstSelect = page.locator(".ldg-table select").first();
  await firstSelect.selectOption({ label: "Suresh" });
  await page.keyboard.press("Alt+l");
  await page.waitForTimeout(800);
  body = await page.textContent("#root");
  check("merge: toast says assignments kept", body.includes("existing assignments kept"));
  const sel = await firstSelect.inputValue();
  check("merge: receiver survived merge", sel === "Suresh", `value=${sel}`);
  check("merge: still 16 patients (no dupes)", (await page.textContent("#root")).includes("16 patients"));

  // ---- Test 2b: totals on the Reconcile screen ----
  await page.keyboard.press("Alt+Enter");
  await page.waitForTimeout(500);
  body = await page.textContent("#root");
  check("reconcile: total paid 6,400 visible", body.includes("6,400"), "sum of Paid col");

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
  check("no-file: no Flabs button", !body2.includes("Load Flabs sheet"));
  check("no-file: no page errors", errors2.length === 0, errors2.join(" | "));
  await b2.close();
  fs.renameSync(`${BUILD}/today-sheet.js.bak`, `${BUILD}/today-sheet.js`);

  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((e) => {
  console.error("TEST CRASH:", e);
  process.exitCode = 1;
});
