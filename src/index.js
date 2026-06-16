require("dotenv").config();
const TelegramBot = require("node-telegram-bot-api");
const path = require("path");
const fs = require("fs");
const logger = require("./logger");

// ── Services ──────────────────────────────────────────
const { getSession, addToHistory, clearSession, getStats: getSessionStats } = require("./services/session");
const { addTask, listTasks, completeTask, deleteTask, clearDoneTasks } = require("./services/tasks");
const { listFiles, readFileContent, searchFiles, checkCredentials: checkDriveCredentials } = require("./services/drive");
const { callGemini } = require("./services/gemini");
const { searchWeb } = require("./services/websearch");
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "cfg", "config.json"), "utf8"));
const PDFDocument = require("pdfkit");
const xlsx = require("xlsx");
const axios = require("axios");
const mammoth = require("mammoth");

// ── Groq (untuk chat cepat) ──────────────────────────
const Groq = require("groq-sdk");
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

// ── SambaNova (Free, OpenAI-compatible) ───────────────
const OpenAI = require("openai");
const sambanova = new OpenAI({
  apiKey: process.env.SAMBANOVA_API_KEY,
  baseURL: "https://api.sambanova.ai/v1",
});
const SAMBANOVA_MODEL = process.env.SAMBANOVA_MODEL || "Meta-Llama-3.3-70B-Instruct";

// ── Inisialisasi Bot ─────────────────────────────────
const ALLOWED_USER_ID = parseInt(process.env.ALLOWED_USER_ID, 10);
const bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN, { polling: true });

function isAuthorized(userId) { return userId === ALLOWED_USER_ID; }

// ── Format Helpers ───────────────────────────────────
function formatTaskList(tasks) {
  if (tasks.length === 0) return "Belum ada tugas.";
  const pending = tasks.filter(t => !t.done);
  const done = tasks.filter(t => t.done);
  let msg = "📋 *DAFTAR TUGAS*\n\n";
  if (pending.length > 0) {
    msg += "⏳ *Belum Selesai:*\n";
    pending.forEach(function(t, i) { msg += (i+1) + ". " + t.text + " (ID: `" + t.id + "`)\n"; });
  }
  if (done.length > 0) {
    msg += "\n✅ *Selesai:*\n";
    done.forEach(function(t) { msg += "~" + t.text + "~\n"; });
  }
  return msg;
}

function formatFileList(files) {
  if (!files || files.length === 0) return "Tidak ada file ditemukan.";
  let msg = "📁 *FILE DI GOOGLE DRIVE*\n\n";
  files.forEach(function(f, i) {
    const date = new Date(f.modifiedTime).toLocaleDateString("id-ID");
    const icon = f.mimeType?.includes("spreadsheet") ? "📊" : 
                 f.mimeType?.includes("document") ? "📄" : 
                 f.mimeType?.includes("folder") ? "📂" : "📎";
    msg += (i+1) + ". " + icon + " " + f.name + "\n   ID: `" + f.id + "`\n   Diubah: " + date + "\n\n";
  });
  return msg;
}

// ── Download folder untuk file ───────────────────────
const DOWNLOAD_DIR = path.resolve("./data/downloads");
if (!fs.existsSync(DOWNLOAD_DIR)) fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

// ── SambaNova AI Call ─────────────────────────────────
async function callSambaNovaAI(history, userMessage) {
  const messages = [{ role: "system", content: CONFIG.llm.system_prompt }];
  history.forEach(function(entry) {
    messages.push({
      role: entry.role === "model" ? "assistant" : "user",
      content: entry.parts[0].text
    });
  });
  messages.push({ role: "user", content: userMessage });

  const response = await sambanova.chat.completions.create({
    model: SAMBANOVA_MODEL,
    messages,
    max_tokens: CONFIG.llm.max_tokens,
    temperature: CONFIG.llm.temperature
  });
  return response.choices[0].message.content.trim();
}

// ── Groq AI Call ─────────────────────────────────────
async function callGroqAI(history, userMessage) {
  const messages = [{ role: "system", content: CONFIG.llm.system_prompt }];
  history.forEach(function(entry) {
    messages.push({
      role: entry.role === "model" ? "assistant" : "user",
      content: entry.parts[0].text
    });
  });
  messages.push({ role: "user", content: userMessage });

  const response = await groq.chat.completions.create({
    model: GROQ_MODEL,
    messages,
    max_tokens: CONFIG.llm.max_tokens,
    temperature: CONFIG.llm.temperature
  });
  return response.choices[0].message.content.trim();
}

// ── Web Search Handler ──────────────────────────────
async function handleWebSearch(chatId, userId, query) {
  const statusMsg = await bot.sendMessage(chatId, "🔍 *Mencari informasi...*", { parse_mode: "Markdown" });
  try {
    const result = await searchWeb(query);
    if (result.total === 0) {
      await bot.editMessageText("❌ Tidak ditemukan hasil untuk: " + query, {
        chat_id: chatId, message_id: statusMsg.message_id, parse_mode: "Markdown"
      });
      return;
    }
    let msg = "🌐 *HASIL PENCARIAN WEB*\n\n_Pertanyaan: " + query + "_\n\n";
    result.results.forEach(function(r, i) {
      msg += (i+1) + ". *" + r.title + "*\n";
      msg += r.snippet.substring(0, 250) + (r.snippet.length > 250 ? "..." : "") + "\n";
      if (r.url) msg += "   🔗 " + r.url + "\n";
      msg += "\n";
    });
    msg += "_Gunakan /cariweb [pertanyaan] untuk pencarian lain._";
    await bot.editMessageText(msg, {
      chat_id: chatId, message_id: statusMsg.message_id,
      parse_mode: "Markdown", disable_web_page_preview: true
    });
  } catch (err) {
    await bot.editMessageText("❌ Gagal mencari: " + err.message, {
      chat_id: chatId, message_id: statusMsg.message_id
    });
  }
}

// ── File Upload Handler ─────────────────────────────
async function handleFileUpload(chatId, userId, msg) {
  const fileId = msg.document?.file_id || msg.photo[msg.photo.length - 1].file_id;
  const fileName = msg.document?.file_name || "gambar.jpg";
  const mimeType = msg.document?.mime_type || "image/jpeg";

  await bot.sendMessage(chatId, "📥 *Menerima file...*", { parse_mode: "Markdown" });

  try {
    // Download file dari Telegram
    const fileInfo = await bot.getFile(fileId);
    const fileUrl = "https://api.telegram.org/file/bot" + process.env.TELEGRAM_BOT_TOKEN + "/" + fileInfo.file_path;
    const localPath = path.join(DOWNLOAD_DIR, Date.now() + "-" + fileName);

    const response = await axios.get(fileUrl, { responseType: "stream", timeout: 30000 });
    const writer = fs.createWriteStream(localPath);
    response.data.pipe(writer);
    await new Promise(function(resolve, reject) {
      writer.on("finish", resolve);
      writer.on("error", reject);
    });

    await bot.sendMessage(chatId, "🔍 *Membaca & menganalisis file...*", { parse_mode: "Markdown" });

    // Baca konten file berdasarkan tipe
    var fileContent = "";
    var ext = path.extname(fileName).toLowerCase();

    if (ext === ".txt" || ext === ".csv") {
      fileContent = fs.readFileSync(localPath, "utf8").substring(0, 4000);
    } else if (ext === ".xlsx" || ext === ".xls") {
      var wb = xlsx.readFile(localPath);
      wb.SheetNames.forEach(function(name) {
        var ws = wb.Sheets[name];
        var csv = xlsx.utils.sheet_to_csv(ws);
        fileContent += "[Sheet: " + name + "]\n" + csv.substring(0, 1000) + "\n\n";
      });
      fileContent = fileContent.substring(0, 4000);
    } else if (ext === ".docx") {
      var result = await mammoth.extractRawText({ path: localPath });
      fileContent = result.value.substring(0, 4000);
    } else if (ext === ".pdf") {
      // Baca PDF sebagai teks sederhana (gunakan library atau fallback)
      fileContent = "[File PDF: " + fileName + ". Konten tidak dapat diekstrak otomatis. Kirim sebagai .txt, .docx, atau .xlsx untuk analisis.]";
    } else if (ext.match(/\.(jpg|jpeg|png|webp)$/)) {
      fileContent = "[Gambar: " + fileName + ". Bot belum support OCR otomatis.]";
    } else {
      fileContent = "[File: " + fileName + " (" + mimeType + "). Format belum didukung untuk dibaca.]";
    }

    // Analisis dengan AI
    var prompt = "Kang Hasan mengirim file '" + fileName + "'.\n\nIsi file:\n" + fileContent + "\n\nLakukan audit/analisis komprehensif:\n1. Ringkasan isi\n2. Data penting yang ditemukan\n3. Temuan/insight\n4. Rekomendasi tindakan\n\nGunakan format terstruktur dengan poin-poin dan tabel jika relevan.";

    var session = getSession(userId);
    var reply = "";
    try {
      reply = await callGroqAI(session.history, prompt);
    } catch (e) {
      try { reply = await callSambaNovaAI(session.history, prompt); }
      catch (e2) {
        try { reply = await callGemini(session.history, prompt); }
        catch (e3) { reply = "❌ Maaf Kang Hasan, semua AI sedang kehabisan kuota. Coba /status untuk cek, atau tunggu beberapa saat."; }
      }
    }

    addToHistory(userId, "File: " + fileName, reply);

    var maxLen = 4000;
    if (reply.length > maxLen) {
      await bot.sendMessage(chatId, "📊 *ANALISIS FILE: " + fileName + "*", { parse_mode: "Markdown" });
      for (var i = 0; i < reply.length; i += maxLen) {
        await bot.sendMessage(chatId, reply.substring(i, i + maxLen));
      }
    } else {
      await bot.sendMessage(chatId, "📊 *ANALISIS FILE:* " + fileName + "\n\n" + reply, { parse_mode: "Markdown" });
    }

    // Bersihkan file sementara
    fs.unlink(localPath, function(err) {
      if (err) logger.warn("File cleanup error: " + err.message);
    });

  } catch (err) {
    logger.error("File upload error: " + err.message);
    await bot.sendMessage(chatId, "❌ Gagal memproses file: " + err.message);
  }
}

// ── Drive Analysis (using Gemini) ────────────────────
async function handleDriveAnalysis(chatId, userId, fileId) {
  try {
    await bot.sendMessage(chatId, "📖 *Membaca file dari Google Drive...*", { parse_mode: "Markdown" });
    const { google } = require("googleapis");
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || "cfg/google-credentials.json";
    const credentials = JSON.parse(fs.readFileSync(credPath, "utf8"));
    const auth = new google.auth.GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
    const drive = google.drive({ version: "v3", auth });
    const meta = await drive.files.get({ fileId, fields: "name,mimeType" });
    const fileName = meta.data.name;
    const mimeType = meta.data.mimeType;

    await bot.sendMessage(chatId, "📄 File: *" + fileName + "*\n🧠 *Menganalisis dengan AI...*", { parse_mode: "Markdown" });

    const result = await readFileContent(fileId, fileName, mimeType);
    if (!result.content) {
      await bot.sendMessage(chatId, "❌ Format file tidak didukung untuk dibaca.");
      return;
    }

    const session = getSession(userId);
    const prompt = "Kang Hasan meminta analisis file bernama '" + fileName + "'.\n\nIsi file:\n" + result.content + "\n\nBerikan analisis komprehensif dalam Bahasa Indonesia:\n1. Ringkasan isi file\n2. Data/informasi penting yang ditemukan\n3. Hal yang perlu diperhatikan\n4. Rekomendasi tindakan selanjutnya";

    const reply = await callGemini(session.history, prompt);
    addToHistory(userId, "Analisis file: " + fileName, reply);

    // Kirim dalam chunks jika terlalu panjang
    const maxLen = 4000;
    if (reply.length > maxLen) {
      await bot.sendMessage(chatId, "📊 *ANALISIS: " + fileName + "*", { parse_mode: "Markdown" });
      for (let i = 0; i < reply.length; i += maxLen) {
        await bot.sendMessage(chatId, reply.substring(i, i + maxLen));
      }
    } else {
      await bot.sendMessage(chatId, "📊 ANALISIS: " + fileName + "\n\n" + reply);
    }
  } catch (err) {
    logger.error("Baca error: " + err.message);
    await bot.sendMessage(chatId, "❌ Gagal membaca file: " + err.message);
  }
}

// ── Message Handler ──────────────────────────────────
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text;
  const hasDoc = msg.document;
  const hasPhoto = msg.photo && msg.photo.length > 0;

  // ── File Upload Handler — baca file dari chat ──
  if ((hasDoc || hasPhoto) && isAuthorized(userId)) {
    await bot.sendChatAction(chatId, "typing");
    await handleFileUpload(chatId, userId, msg);
    return;
  }

  if (!text) return;

  if (!isAuthorized(userId)) {
    await bot.sendMessage(chatId, "⛔ Akses tidak diizinkan.");
    return;
  }

  // ── /start ──
  if (text === "/start") {
    await bot.sendMessage(chatId,
      "👋 *Halo Kang Hasan!*\n\n"
      + "HuZn Assistant v2.0 — *Triple AI* + Baca File + Buat Dokumen!\n\n"
      + "📌 *COMMAND:*\n"
      + "━━━━━━━━━━━━━━━━\n"
      + "📋 *TUGAS:*\n"
      + "  /tugas [nama] — Tambah tugas\n"
      + "  /daftar — Lihat semua tugas\n"
      + "  /selesai [ID] — Tandai selesai\n"
      + "  /hapus [ID] — Hapus tugas\n"
      + "  /bersih — Hapus tugas selesai\n\n"
      + "📁 *FILE & DOKUMEN:*\n"
      + "  Kirim file langsung — Bot baca & analisis otomatis\n"
      + "  /buatpdf [teks] — Buat PDF dari teks\n"
      + "  /buatexcel [data] — Buat spreadsheet\n\n"
      + "☁️ *GOOGLE DRIVE:*\n"
      + "  /drive — Lihat file Drive\n"
      + "  /cari [nama] — Cari file\n"
      + "  /baca [ID] — Baca & analisis file\n\n"
      + "🌐 *WEB SEARCH:*\n"
      + "  /cariweb [pertanyaan] — Cari info dari internet\n\n"
      + "⚙️ *LAINNYA:*\n"
      + "  /ringkas [teks] — Ringkas teks\n"
      + "  /reset — Hapus riwayat chat\n"
      + "  /status — Info sistem\n"
      + "  /bantuan — Panduan lengkap\n\n"
      + "Atau ketik pertanyaan apa saja langsung! 🚀",
      { parse_mode: "Markdown" }
    );
    return;
  }

  // ── /bantuan ──
  if (text === "/bantuan") {
    await bot.sendMessage(chatId,
      "📖 *PANDUAN HuZn ASSISTANT v2.0*\n\n"
      + "🤖 *TENTANG SAYA:*\n"
      + "Saya asisten AI Kang Hasan dengan 3 otak AI + kemampuan baca & buat dokumen.\n\n"
      + "📁 *FILE & DOKUMEN:*\n"
      + "  • Kirim file (PDF/Excel/Word/Gambar) → Bot baca & analisis\n"
      + "  • /buatpdf [teks] → Buat PDF rapi\n"
      + "  • /buatexcel [data] → Buat spreadsheet\n"
      + "  Contoh: /buatexcel Nama|Qty|Harga\\nKain|10|50000\\nBenang|5|2000\n\n"
      + "📋 *TUGAS HARIAN:*\n"
      + "  /tugas Finishing sample kemeja\n"
      + "  /daftar\n"
      + "  /selesai [ID]\n"
      + "  /hapus [ID]\n"
      + "  /bersih\n\n"
      + "☁️ *GOOGLE DRIVE:*\n"
      + "  /drive — list 20 file terbaru\n"
      + "  /cari aequus — cari file\n"
      + "  /baca [file-id] — baca & analisis dengan AI\n\n"
      + "🌐 *WEB SEARCH:*\n"
      + "  /cariweb harga kain terbaru 2026\n"
      + "  /cariweb trend fashion 2026\n"
      + "  /cariweb cara membuat pola blazer\n\n"
      + "💡 *TIPS:*\n"
      + "• Chat langsung untuk pertanyaan umum\n"
      + "• Bot ingat 30 percakapan terakhir\n"
      + "• /reset untuk hapus memori\n"
      + "• Kirim file langsung ke chat untuk analisis otomatis",
      { parse_mode: "Markdown" }
    );
    return;
  }

  // ── /reset ──
  if (text === "/reset") {
    clearSession(userId);
    await bot.sendMessage(chatId, "🧹 Riwayat percakapan dihapus.");
    return;
  }

  // ── /status ──
  if (text === "/status") {
    const session = getSession(userId);
    const historyLen = Math.floor(session.history.length / 2);
    const tasks = listTasks();
    const pending = tasks.filter(t => !t.done).length;
    const driveOk = checkDriveCredentials();
    const sambanovaOk = process.env.SAMBANOVA_API_KEY && !process.env.SAMBANOVA_API_KEY.startsWith("FILL_");
    await bot.sendMessage(chatId,
      "📊 *STATUS SISTEM*\n\n"
      + "🧠 AI Chat: Groq (" + GROQ_MODEL + ")\n"
      + "🧠 AI Chat #2: SambaNova (" + SAMBANOVA_MODEL + ")\n"
      + "🧠 AI Analisis: Gemini 2.5 Flash\n"
      + "💬 Riwayat chat: " + historyLen + " pesan\n"
      + "📋 Tugas pending: " + pending + "/" + tasks.length + "\n"
      + "☁️ Google Drive: " + (driveOk ? "✅ Terhubung" : "❌ Belum konfigurasi") + "\n"
      + "🌐 Web Search: ✅ Aktif (DuckDuckGo)\n"
      + "🆓 SambaNova: " + (sambanovaOk ? "✅ Gratis" : "❌ Tidak terkonfigurasi") + "\n"
      + "👤 User ID: " + userId,
      { parse_mode: "Markdown" }
    );
    return;
  }

  // ── /tugas ──
  if (text.startsWith("/tugas")) {
    const taskText = text.replace("/tugas", "").trim();
    if (!taskText) { await bot.sendMessage(chatId, "Format: /tugas Nama pekerjaan"); return; }
    const task = addTask(taskText);
    await bot.sendMessage(chatId, "✅ *Tugas ditambahkan:*\n" + taskText + "\nID: `" + task.id + "`", { parse_mode: "Markdown" });
    return;
  }

  // ── /daftar ──
  if (text === "/daftar") {
    await bot.sendMessage(chatId, formatTaskList(listTasks()), { parse_mode: "Markdown" });
    return;
  }

  // ── /selesai ──
  if (text.startsWith("/selesai")) {
    const id = text.replace("/selesai", "").trim();
    if (!id) { await bot.sendMessage(chatId, "Format: /selesai ID_TUGAS"); return; }
    const task = completeTask(id);
    if (!task) { await bot.sendMessage(chatId, "❌ Tugas ID " + id + " tidak ditemukan."); return; }
    await bot.sendMessage(chatId, "✅ *Selesai:* " + task.text, { parse_mode: "Markdown" });
    return;
  }

  // ── /hapus ──
  if (text.startsWith("/hapus")) {
    const id = text.replace("/hapus", "").trim();
    if (!id) { await bot.sendMessage(chatId, "Format: /hapus ID_TUGAS"); return; }
    const task = deleteTask(id);
    if (!task) { await bot.sendMessage(chatId, "❌ Tugas ID " + id + " tidak ditemukan."); return; }
    await bot.sendMessage(chatId, "🗑️ *Dihapus:* " + task.text, { parse_mode: "Markdown" });
    return;
  }

  // ── /bersih ──
  if (text === "/bersih") {
    clearDoneTasks();
    await bot.sendMessage(chatId, "✅ Semua tugas selesai telah dihapus.");
    return;
  }

  // ── /ringkas ──
  if (text.startsWith("/ringkas")) {
    const content = text.replace("/ringkas", "").trim();
    if (!content) { await bot.sendMessage(chatId, "Format: /ringkas [teks yang ingin diringkas]"); return; }
    await bot.sendChatAction(chatId, "typing");
    try {
      const session = getSession(userId);
      const prompt = "Ringkas teks berikut secara teknis dan terstruktur dalam Bahasa Indonesia. Tampilkan poin-poin utama:\n\n" + content;
      const reply = await callGroqAI([], prompt);
      await bot.sendMessage(chatId, "📝 *RINGKASAN:*\n\n" + reply, { parse_mode: "Markdown" });
    } catch (err) {
      await bot.sendMessage(chatId, "❌ Gagal meringkas. Coba lagi.");
    }
    return;
  }

  // ── /cariweb [query] ──
  if (text.startsWith("/cariweb")) {
    const query = text.replace("/cariweb", "").trim();
    if (!query) { await bot.sendMessage(chatId, "🌐 Format: /cariweb [pertanyaan]\nContoh: /cariweb harga kain katun 2026"); return; }
    await handleWebSearch(chatId, userId, query);
    return;
  }

  // ── /drive ──
  if (text === "/drive") {
    await bot.sendChatAction(chatId, "typing");
    try {
      await bot.sendMessage(chatId, "☁️ *Mengakses Google Drive...*", { parse_mode: "Markdown" });
      const files = await listFiles(null, 20);
      await bot.sendMessage(chatId, formatFileList(files), { parse_mode: "Markdown" });
      await bot.sendMessage(chatId, "💡 Gunakan /baca [ID] untuk analisis file dengan AI.");
    } catch (err) {
      logger.error("Drive error: " + err.message);
      await bot.sendMessage(chatId, "❌ " + err.message);
    }
    return;
  }

  // ── /cari [nama] — Cari file di Drive ──
  if (text === "/cari" || text.startsWith("/cari ")) {
    const query = text.replace("/cari", "").trim();
    if (!query) { await bot.sendMessage(chatId, "Format: /cari nama_file"); return; }
    await bot.sendChatAction(chatId, "typing");
    try {
      await bot.sendMessage(chatId, "🔍 *Mencari file...*", { parse_mode: "Markdown" });
      const files = await searchFiles(query);
      await bot.sendMessage(chatId, formatFileList(files), { parse_mode: "Markdown" });
    } catch (err) {
      await bot.sendMessage(chatId, "❌ " + err.message);
    }
    return;
  }

  // ── /baca ──
  if (text.startsWith("/baca")) {
    const fileId = text.replace("/baca", "").trim();
    if (!fileId) {
      await bot.sendMessage(chatId, "Format: /baca [file-id]\nDapatkan ID dari /drive atau /cari");
      return;
    }
    await handleDriveAnalysis(chatId, userId, fileId);
    return;
  }

  // ── /buatpdf [teks] ──
  if (text.startsWith("/buatpdf")) {
    const content = text.replace("/buatpdf", "").trim();
    if (!content) {
      await bot.sendMessage(chatId, "Format: /buatpdf [teks]\nContoh: /buatpdf Laporan Produksi Bulan Ini");
      return;
    }
    await bot.sendChatAction(chatId, "upload_document");
    try {
      const doc = new PDFDocument();
      const filePath = path.join(DOWNLOAD_DIR, "huZn-report-" + Date.now() + ".pdf");
      const stream = fs.createWriteStream(filePath);
      doc.pipe(stream);
      doc.fontSize(16).font("Helvetica-Bold").text("📄 HuZn Assistant Report", { align: "center" });
      doc.moveDown(0.5);
      doc.fontSize(10).font("Helvetica").text("Dibuat: " + new Date().toLocaleString("id-ID"), { align: "center" });
      doc.moveDown();
      doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor("#cccccc").stroke();
      doc.moveDown(0.5);
      doc.fontSize(11).font("Helvetica").text(content, {
        align: "justify",
        lineGap: 4,
        paragraphGap: 8
      });
      doc.end();
      await new Promise(function(resolve) { stream.on("finish", resolve); });
      await bot.sendDocument(chatId, filePath, { caption: "📄 *PDF siap:* " + content.substring(0, 50) }, { parse_mode: "Markdown" });
      fs.unlink(filePath, function() {});
    } catch (err) {
      logger.error("PDF error: " + err.message);
      await bot.sendMessage(chatId, "❌ Gagal membuat PDF: " + err.message);
    }
    return;
  }

  // ── /buatexcel [data] ──
  if (text.startsWith("/buatexcel")) {
    const dataText = text.replace("/buatexcel", "").trim();
    if (!dataText) {
      await bot.sendMessage(chatId, "Format: /buatexcel [data]\nGunakan | untuk kolom, \\n untuk baris\nContoh: /buatexcel Nama|Qty|Harga\\nKain|10|50000");
      return;
    }
    await bot.sendChatAction(chatId, "upload_document");
    try {
      const rows = dataText.split("\n").map(function(r) { return r.split("|"); });
      const ws = xlsx.utils.aoa_to_sheet(rows);
      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, ws, "Data");
      const filePath = path.join(DOWNLOAD_DIR, "huZn-data-" + Date.now() + ".xlsx");
      xlsx.writeFile(wb, filePath);
      await bot.sendDocument(chatId, filePath, { caption: "📊 *Spreadsheet siap*" }, { parse_mode: "Markdown" });
      fs.unlink(filePath, function() {});
    } catch (err) {
      logger.error("Excel error: " + err.message);
      await bot.sendMessage(chatId, "❌ Gagal membuat Excel: " + err.message);
    }
    return;
  }

  // ── Free Chat via Groq ──
  await bot.sendChatAction(chatId, "typing");
  logger.info("[USER:" + userId + "] " + text.substring(0, 120));
  try {
    const session = getSession(userId);
    const reply = await callGroqAI(session.history, text);
    addToHistory(userId, text, reply);

    // Kirim dalam chunks jika terlalu panjang — tanpa parse_mode untuk hindari error Markdown
    const maxLen = 4000;
    if (reply.length > maxLen) {
      for (let i = 0; i < reply.length; i += maxLen) {
        await bot.sendMessage(chatId, reply.substring(i, i + maxLen));
      }
    } else {
      // Hapus parse_mode untuk respons AI karena bisa mengandung karakter khusus
      await bot.sendMessage(chatId, reply);
    }
    logger.info("[BOT->" + userId + "] " + reply.substring(0, 100));
  } catch (err) {
    logger.error("Chat error: " + err.message);
    // Fallback 1: coba dengan SambaNova jika Groq gagal
    try {
      const session = getSession(userId);
      const reply = await callSambaNovaAI(session.history, text);
      addToHistory(userId, text, reply + "\n\n- dibalas oleh SambaNova (Groq sedang sibuk)");
      await bot.sendMessage(chatId, reply);
    } catch (err2) {
      logger.error("Fallback SambaNova also failed: " + err2.message);
      // Fallback 2: coba dengan Gemini jika Groq dan SambaNova gagal
      try {
        const session = getSession(userId);
        const reply = await callGemini(session.history, text);
        addToHistory(userId, text, reply + "\n\n- dibalas oleh Gemini (Groq & SambaNova sedang bermasalah)");
        await bot.sendMessage(chatId, reply);
      } catch (err3) {
        logger.error("Fallback Gemini also failed: " + err3.message);
        await bot.sendMessage(chatId, "❌ Maaf Kang Hasan, semua AI sedang bermasalah. Coba /status untuk cek sistem.");
      }
    }
  }
});



// ── Health / HTTP Server untuk Render & UptimeRobot ──
const http = require("http");
const PORT = process.env.PORT || 3000;
const server = http.createServer(function(req, res) {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      status: "ok",
      uptime: Math.floor(process.uptime()),
      memory: process.memoryUsage(),
      sessions: getSessionStats().active_sessions,
      timestamp: new Date().toISOString()
    }));
  } else {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, "0.0.0.0", function() {
  logger.info(`Health server listening on port ${PORT}`);
  console.log(`║  Health HTTP : http://0.0.0.0:${PORT}/health`);
});

// ── Polling error recovery ──
let pollingErrorCount = 0;
bot.on("polling_error", function(err) {
  const msg = err?.message || String(err);
  logger.error("[polling_error] " + msg);

  // 409 Conflict: ada instance lain yang jalan
  if (msg.includes("409")) {
    pollingErrorCount++;
    logger.warn("⚠️ 409 Conflict detected (count: " + pollingErrorCount + ") — mungkin ada instance bot lain");

    if (pollingErrorCount >= 5) {
      logger.warn("🔄 Too many 409 errors. Restarting polling...");
      pollingErrorCount = 0;
      try {
        bot.stopPolling();
        setTimeout(function() {
          bot.startPolling();
          logger.info("✅ Polling restarted");
        }, 3000);
      } catch (e) {
        logger.error("Failed to restart polling: " + e.message);
      }
    }
  } else if (msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT") || msg.includes("socket hang up")) {
    // Network errors — reconnect gracefully
    logger.warn("🌐 Network polling error, will auto-recover...");
  } else {
    // Other polling errors
    pollingErrorCount = 0;
  }
});

// ── HTTP error on bot ──
bot.on("webhook_error", function(err) {
  logger.error("[webhook_error] " + (err?.message || String(err)));
});

// ── Startup ──────────────────────────────────────────
const driveStatus = checkDriveCredentials();
console.log("");
console.log("╔══════════════════════════════════════════════╗");
console.log("║        HuZn Assistant v2.5 STARTED           ║");
console.log("╠══════════════════════════════════════════════╣");
console.log("║  AI Chat   : Groq (" + GROQ_MODEL + ")");
console.log("║  AI Chat #2: SambaNova (" + SAMBANOVA_MODEL + ")");
console.log("║  AI Analisis: Gemini " + (process.env.GEMINI_MODEL || "2.5 Flash"));
console.log("║  Web Search : DuckDuckGo (Gratis)");
console.log("║  Google Drive: " + (driveStatus ? "✅ Terhubung" : "❌ Butuh konfigurasi"));
console.log("║  Session    : File-persisted (auto-save tiap 60s)");
console.log("║  User ID    : " + process.env.ALLOWED_USER_ID);
console.log("║  Session TTL: " + (CONFIG.session.ttl_ms / 60000) + " menit");
console.log("║  Health HTTP : http://0.0.0.0:" + PORT + "/health");
console.log("╚══════════════════════════════════════════════╝");
console.log("");

// ── Graceful shutdown ──
function gracefulShutdown(signal) {
  logger.info(signal + " received. Stopping bot gracefully...");
  bot.stopPolling();
  server.close(function() {
    logger.info("Health server closed.");
    process.exit(0);
  });
  // Force exit after 5 seconds
  setTimeout(function() {
    logger.warn("Force exit after timeout");
    process.exit(1);
  }, 5000);
}

process.on("SIGINT", function() { gracefulShutdown("SIGINT"); });
process.on("SIGTERM", function() { gracefulShutdown("SIGTERM"); });

// ── Global error handlers ──
process.on("uncaughtException", function(err) {
  logger.error("⚠️ UNCAUGHT EXCEPTION: " + err.message);
  logger.error(err.stack);
  // PM2 will auto-restart — safer to exit than continue in corrupted state
  bot.stopPolling();
  server.close(function() {
    process.exit(1);
  });
  setTimeout(function() { process.exit(1); }, 3000);
});

process.on("unhandledRejection", function(err) {
  logger.error("⚠️ UNHANDLED REJECTION: " + (err?.message || err));
});

// ── Memory usage monitor ──
setInterval(function() {
  const mem = process.memoryUsage();
  // Log warning if memory usage is high (>300MB)
  if (mem.heapUsed > 300 * 1024 * 1024) {
    logger.warn("⚠️ High memory usage: " + Math.round(mem.heapUsed / 1024 / 1024) + "MB");
  }
}, 300000); // Check every 5 minutes
