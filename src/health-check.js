require("dotenv").config();
const https = require("https");

console.log("\n=== HEALTH CHECK ===\n");

let allOk = true;

// Cek 1: Environment variables
const required = ["TELEGRAM_BOT_TOKEN", "GEMINI_API_KEY", "ALLOWED_USER_ID"];
for (const key of required) {
  if (!process.env[key] || process.env[key].startsWith("FILL_")) {
    console.log(`[FAIL] ${key} — tidak diisi`);
    allOk = false;
  } else {
    console.log(`[OK]   ${key} — tersedia`);
  }
}

// Cek 2: Validasi token Telegram via API
const token = process.env.TELEGRAM_BOT_TOKEN;
if (token && !token.startsWith("FILL_")) {
  const url = `https://api.telegram.org/bot${token}/getMe`;
  https.get(url, (res) => {
    let data = "";
    res.on("data", (chunk) => (data += chunk));
    res.on("end", () => {
      try {
        const json = JSON.parse(data);
        if (json.ok) {
          console.log(`[OK]   Telegram Token — @${json.result.username}`);
        } else {
          console.log(`[FAIL] Telegram Token — ${json.description}`);
          allOk = false;
        }
      } catch {
        console.log("[FAIL] Telegram Token — Response parse error");
        allOk = false;
      }
      printResult();
    });
  }).on("error", (err) => {
    console.log(`[FAIL] Telegram API — ${err.message}`);
    allOk = false;
    printResult();
  });
} else {
  printResult();
}

function printResult() {
  console.log("\n" + "=".repeat(20));
  if (allOk) {
    console.log("RESULT: SEMUA OK — Bot siap dijalankan.");
  } else {
    console.log("RESULT: ADA MASALAH — Periksa item [FAIL] di atas.");
  }
  console.log("=".repeat(20) + "\n");
}
