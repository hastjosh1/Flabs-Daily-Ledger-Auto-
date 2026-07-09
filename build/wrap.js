// Wrap bundle.js into the single-file DailyLedger.html shell.
// New in this build: <script src="today-sheet.js"></script> before the bundle —
// that file (written by flabs-fetch) sets window.__FLABS_TODAY__ for auto-load.
// If it's missing the browser logs a 404 and the app just behaves as before.
const fs = require("fs");

const bundle = fs.readFileSync("bundle.js", "utf8").replace(/<\/script>/g, "<\\/script>");

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Daily Ledger — Lab Accounting</title>
<style>
  html, body { margin: 0; padding: 0; background: #EDE8DC; }
  #root { max-width: 1180px; margin: 18px auto; padding: 0 10px; }
  @media print {
    html, body { background: #fff; }
    #root { max-width: none; margin: 0; padding: 0; }
  }
</style>
</head>
<body>
<div id="root"></div>
<script src="today-sheet.js"></script>
<script>
${bundle}
</script>
</body>
</html>
`;

fs.writeFileSync("DailyLedger.html", html);
console.log("DailyLedger.html written,", (html.length / 1024).toFixed(0), "KB");
