// Verify Alt+L triggers a REAL live fetch via server.js (must already be
// running on 127.0.0.1:8787) and merges the result into the open ledger.
const { chromium } = require("playwright");

const URL = "file:///E:/DailyLedgerTools/build/DailyLedger.html";
let failures = 0;
function check(name, ok, extra = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  (" + extra + ")" : ""}`);
  if (!ok) failures++;
}

(async () => {
  // Confirm the server is actually reachable before testing against it.
  const ping = await fetch("http://127.0.0.1:8787/ping").catch(() => null);
  check("server: reachable on 127.0.0.1:8787", !!ping && ping.ok);

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(URL);
  await page.waitForTimeout(1000);

  console.log("Pressing Alt+L (this triggers a REAL Flabs fetch, ~5-15s)...");
  await page.keyboard.press("Alt+l");

  // Toast should flip to "Fetching..." almost immediately.
  await page.waitForTimeout(400);
  let body = await page.textContent("#root");
  check("shows fetching toast", /Fetching latest sheet from Flabs/.test(body));

  // Wait for the real fetch to complete (opens its own Chrome window via the
  // server, downloads, responds) — give it up to 40s.
  await page.waitForFunction(
    () => document.querySelector("#root")?.textContent?.includes("Loaded") ||
          document.querySelector("#root")?.textContent?.includes("Updated from"),
    { timeout: 40000 }
  ).catch(() => {});

  body = await page.textContent("#root");
  check("loaded/updated toast appeared", /Loaded \d+ patients from|Updated from/.test(body));
  check("patients pill present", /\d+ patients/.test(body));
  check("no page errors", errors.length === 0, errors.join(" | "));

  await browser.close();
  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
})().catch((e) => {
  console.error("TEST CRASH:", e);
  process.exitCode = 1;
});
