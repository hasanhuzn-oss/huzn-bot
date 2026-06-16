const { callGemini } = require("../services/gemini");
const { getSession, addToHistory, clearSession } = require("../services/session");
const { addTask, listTasks, completeTask, deleteTask, clearDoneTasks } = require("../services/tasks");
const { listFiles, readFileContent, searchFiles } = require("../services/drive");
const logger = require("../logger");

const ALLOWED_USER_ID = parseInt(process.env.ALLOWED_USER_ID, 10);

function isAuthorized(userId) { return userId === ALLOWED_USER_ID; }

function formatTaskList(tasks) {
  if (tasks.length === 0) return "Belum ada tugas.";
  const pending = tasks.filter(t => !t.done);
  const done = tasks.filter(t => t.done);
  let msg = "DAFTAR TUGAS\n\n";
  if (pending.length > 0) {
    msg += "Belum Selesai:\n";
    pending.forEach(function(t, i) { msg += (i+1) + ". " + t.text + " (ID: " + t.id + ")\n"; });
  }
  if (done.length > 0) {
    msg += "\nSudah Selesai:\n";
    done.forEach(function(t) { msg += "- " + t.text + "\n"; });
  }
  return msg;
}

function formatFileList(files) {
  if (!files || files.length === 0) return "Tidak ada file ditemukan.";
  let msg = "FILE DI GOOGLE DRIVE\n\n";
  files.forEach(function(f, i) {
    const date = new Date(f.modifiedTime).toLocaleDateString("id-ID");
    msg += (i+1) + ". " + f.name + "\n   ID: " + f.id + "\n   Diubah: " + date + "\n\n";
  });
  return msg;
}

async function handleMessage(bot, msg) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text;

  if (!text) return;

  if (!isAuthorized(userId)) {
    await bot.sendMessage(chatId, "Akses tidak diizinkan.");
    return;
  }

  if (text === "/start") {
    await bot.sendMessage(chatId,
      "HuZn Assistant aktif!\n\nHalo Kang Hasan! Saya siap membantu.\n\n" +
      "COMMAND:\n" +
      "/tugas [nama] - Tambah tugas\n" +
      "/daftar - Lihat tugas\n" +
      "/selesai [ID] - Tandai selesai\n" +
      "/hapus [ID] - Hapus tugas\n" +
      "/bersih - Hapus tugas selesai\n" +
      "/ringkas [teks] - Ringkas teks\n" +
      "/drive - Lihat file Google Drive\n" +
      "/cari [nama] - Cari file di Drive\n" +
      "/baca [ID] - Baca dan analisis file\n" +
      "/reset - Hapus riwayat chat\n" +
      "/status - Info sistem\n" +
      "/bantuan - Panduan lengkap"
    );
    return;
  }

  if (text === "/bantuan") {
    await bot.sendMessage(chatId,
      "PANDUAN HuZn ASSISTANT\n\n" +
      "TUGAS HARIAN:\n" +
      "/tugas Finishing sample kemeja\n" +
      "/daftar\n" +
      "/selesai [ID]\n" +
      "/hapus [ID]\n" +
      "/bersih\n\n" +
      "GOOGLE DRIVE:\n" +
      "/drive - list file terbaru\n" +
      "/cari aequus - cari file\n" +
      "/baca [file-id] - baca dan analisis\n\n" +
      "LAINNYA:\n" +
      "/ringkas [teks panjang]\n" +
      "/reset - hapus memori chat\n" +
      "/status - info sistem"
    );
    return;
  }

  if (text === "/reset") {
    clearSession(userId);
    await bot.sendMessage(chatId, "Riwayat percakapan dihapus.");
    return;
  }

  if (text === "/status") {
    const session = getSession(userId);
    const historyLen = Math.floor(session.history.length / 2);
    const tasks = listTasks();
    const pending = tasks.filter(t => !t.done).length;
    await bot.sendMessage(chatId,
      "STATUS SISTEM\n\n" +
      "Pesan dalam memori: " + historyLen + "\n" +
      "Tugas pending: " + pending + "\n" +
      "Total tugas: " + tasks.length + "\n" +
      "Model: llama-3.3-70b-versatile\n" +
      "Provider: Groq\n" +
      "Google Drive: Terhubung"
    );
    return;
  }

  if (text.startsWith("/tugas")) {
    const taskText = text.replace("/tugas", "").trim();
    if (!taskText) { await bot.sendMessage(chatId, "Format: /tugas Nama pekerjaan"); return; }
    const task = addTask(taskText);
    await bot.sendMessage(chatId, "Tugas ditambahkan:\n" + taskText + "\nID: " + task.id);
    return;
  }

  if (text === "/daftar") {
    await bot.sendMessage(chatId, formatTaskList(listTasks()));
    return;
  }

  if (text.startsWith("/selesai")) {
    const id = text.replace("/selesai", "").trim();
    if (!id) { await bot.sendMessage(chatId, "Format: /selesai ID_TUGAS"); return; }
    const task = completeTask(id);
    if (!task) { await bot.sendMessage(chatId, "Tugas ID " + id + " tidak ditemukan."); return; }
    await bot.sendMessage(chatId, "Tugas selesai: " + task.text);
    return;
  }

  if (text.startsWith("/hapus")) {
    const id = text.replace("/hapus", "").trim();
    if (!id) { await bot.sendMessage(chatId, "Format: /hapus ID_TUGAS"); return; }
    const task = deleteTask(id);
    if (!task) { await bot.sendMessage(chatId, "Tugas ID " + id + " tidak ditemukan."); return; }
    await bot.sendMessage(chatId, "Tugas dihapus: " + task.text);
    return;
  }

  if (text === "/bersih") {
    clearDoneTasks();
    await bot.sendMessage(chatId, "Semua tugas selesai telah dihapus.");
    return;
  }

  if (text.startsWith("/ringkas")) {
    const content = text.replace("/ringkas", "").trim();
    if (!content) { await bot.sendMessage(chatId, "Format: /ringkas [teks yang ingin diringkas]"); return; }
    await bot.sendChatAction(chatId, "typing");
    try {
      const session = getSession(userId);
      const prompt = "Ringkas teks berikut secara teknis dalam Bahasa Indonesia:\n\n" + content;
      const reply = await callGemini(session.history, prompt);
      await bot.sendMessage(chatId, "RINGKASAN:\n\n" + reply);
    } catch (err) {
      await bot.sendMessage(chatId, "Gagal meringkas. Coba lagi.");
    }
    return;
  }

  if (text === "/drive") {
    await bot.sendChatAction(chatId, "typing");
    try {
      await bot.sendMessage(chatId, "Mengakses Google Drive...");
      const files = await listFiles(null, 20);
      await bot.sendMessage(chatId, formatFileList(files));
      await bot.sendMessage(chatId, "Gunakan /baca [ID] untuk analisis file.");
    } catch (err) {
      logger.error("Drive error: " + err.message);
      await bot.sendMessage(chatId, "Gagal akses Drive: " + err.message);
    }
    return;
  }

  if (text.startsWith("/cari")) {
    const query = text.replace("/cari", "").trim();
    if (!query) { await bot.sendMessage(chatId, "Format: /cari nama_file"); return; }
    await bot.sendChatAction(chatId, "typing");
    try {
      await bot.sendMessage(chatId, "Mencari file...");
      const files = await searchFiles(query);
      await bot.sendMessage(chatId, formatFileList(files));
    } catch (err) {
      await bot.sendMessage(chatId, "Gagal mencari: " + err.message);
    }
    return;
  }

  if (text.startsWith("/baca")) {
    const fileId = text.replace("/baca", "").trim();
    if (!fileId) {
      await bot.sendMessage(chatId, "Format: /baca [file-id]\nDapatkan ID dari /drive atau /cari");
      return;
    }
    await bot.sendChatAction(chatId, "typing");
    try {
      await bot.sendMessage(chatId, "Membaca file dari Google Drive...");
      const { google } = require("googleapis");
      const fs = require("fs");
      const credentials = JSON.parse(fs.readFileSync("cfg/google-credentials.json", "utf8"));
      const auth = new google.auth.GoogleAuth({ credentials, scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
      const drive = google.drive({ version: "v3", auth });
      const meta = await drive.files.get({ fileId, fields: "name,mimeType" });
      const fileName = meta.data.name;
      const mimeType = meta.data.mimeType;
      await bot.sendMessage(chatId, "File: " + fileName + "\nSedang dianalisis AI...");
      const result = await readFileContent(fileId, fileName, mimeType);
      if (!result.content) {
        await bot.sendMessage(chatId, "Format file tidak didukung untuk dibaca.");
        return;
      }
      const session = getSession(userId);
      const prompt = "Kang Hasan meminta analisis file bernama '" + fileName + "'.\n\nIsi file:\n" + result.content + "\n\nBerikan analisis komprehensif dalam Bahasa Indonesia: isi file, status progres, hal yang perlu diperhatikan, dan rekomendasi tindakan selanjutnya.";
      const reply = await callGemini(session.history, prompt);
      addToHistory(userId, "Analisis file: " + fileName, reply);
      await bot.sendMessage(chatId, "ANALISIS: " + fileName + "\n\n" + reply);
    } catch (err) {
      logger.error("Baca error: " + err.message);
      await bot.sendMessage(chatId, "Gagal membaca file: " + err.message);
    }
    return;
  }

  await bot.sendChatAction(chatId, "typing");
  logger.info("[USER:" + userId + "] " + text.substring(0, 80));
  try {
    const session = getSession(userId);
    const reply = await callGemini(session.history, text);
    addToHistory(userId, text, reply);
    await bot.sendMessage(chatId, reply);
    logger.info("[BOT->" + userId + "] " + reply.substring(0, 80));
  } catch (err) {
    logger.error("Handler error: " + err.message);
    await bot.sendMessage(chatId, "Terjadi error. Coba lagi.");
  }
}

module.exports = { handleMessage };