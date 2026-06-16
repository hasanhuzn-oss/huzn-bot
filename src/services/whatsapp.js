const fs = require("fs");
const path = require("path");
const logger = require("../logger");

const AUTH_FOLDER = path.resolve("./data/wa-auth");
const WA_NUMBER = process.env.WA_NUMBER;

let sock = null;
let messageStore = [];
let isConnected = false;
let isConnecting = false;
let hasRequestedPairing = false;
let onMessageCallback = null;
let onPairingCodeCallback = null;

/**
 * Set callback for when a new WhatsApp message arrives
 */
function setOnMessageCallback(callback) {
  onMessageCallback = callback;
}

/**
 * Set callback for when a pairing code is generated
 */
function setOnPairingCodeCallback(callback) {
  onPairingCodeCallback = callback;
}

/**
 * Get recent messages for a specific chat JID
 */
function getRecentMessages(chatId, limit = 20) {
  return messageStore
    .filter(function(m) { return m.remoteJid === chatId; })
    .slice(-limit);
}

/**
 * Get all unique chat JIDs
 */
function getAllChats() {
  var jids = [];
  messageStore.forEach(function(m) {
    if (jids.indexOf(m.remoteJid) === -1) {
      jids.push(m.remoteJid);
    }
  });
  return jids;
}

/**
 * Get the display name for a JID
 */
function formatJid(jid) {
  if (!jid) return "Unknown";
  if (jid.endsWith("@s.whatsapp.net")) {
    var number = jid.replace("@s.whatsapp.net", "");
    return number.startsWith("62") ? "0" + number.substring(2) : number;
  }
  if (jid.endsWith("@g.us")) return "Group: " + jid;
  return jid;
}

/**
 * Extract message text from various message types
 */
function extractMessageText(msg) {
  if (!msg || !msg.message) return null;

  var text =
    msg.message.conversation ||
    (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text) ||
    (msg.message.imageMessage && msg.message.imageMessage.caption) ||
    (msg.message.videoMessage && msg.message.videoMessage.caption) ||
    (msg.message.documentMessage && msg.message.documentMessage.caption);

  if (text) return text;

  // Check for other message types
  if (msg.message.imageMessage) return "📷 [Gambar]";
  if (msg.message.videoMessage) return "🎥 [Video]";
  if (msg.message.audioMessage) return "🎵 [Audio]";
  if (msg.message.stickerMessage) return "🎨 [Stiker]";
  if (msg.message.documentMessage) {
    var doc = msg.message.documentMessage;
    return "📄 [Dokumen: " + (doc.fileName || "unknown") + "]";
  }
  if (msg.message.locationMessage) return "📍 [Lokasi]";
  if (msg.message.contactMessage) return "👤 [Kontak]";

  return "💬 [Pesan tidak dapat dibaca]";
}

/**
 * Start WhatsApp connection with Baileys
 */
async function startWhatsApp() {
  if (isConnecting || isConnected) return;
  isConnecting = true;

  try {
    // Dynamic import for ESM module
    const baileys = await import("@whiskeysockets/baileys");
    const makeWASocket = baileys.default;
    const useMultiFileAuthState = baileys.useMultiFileAuthState;
    const DisconnectReason = baileys.DisconnectReason;
    const pino = (await import("pino")).default;

    // Ensure auth folder exists
    if (!fs.existsSync(AUTH_FOLDER)) {
      fs.mkdirSync(AUTH_FOLDER, { recursive: true });
    }

    var { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);

    // Reset pairing flag on new connection
    hasRequestedPairing = false;

    // Use realistic browser fingerprint to avoid WhatsApp detection
    sock = makeWASocket({
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: "warn" }),
      browser: ["Chrome", "Windows", "120.0.6099.109"],
    });

    // ── Save credentials on update ──
    sock.ev.on("creds.update", saveCreds);

    // ── Request pairing code after socket is ready ──
    // Use multiple attempts to ensure the socket is ready
    async function requestPairingWithRetry(attempts, delay) {
      for (var i = 0; i < attempts; i++) {
        try {
          if (hasRequestedPairing || !sock) return;
          var isRegistered = sock?.authState?.creds?.registered || state?.creds?.registered;
          if (isRegistered) {
            logger.info("✅ WhatsApp already registered, skipping pairing.");
            return;
          }
          if (!WA_NUMBER) {
            logger.warn("⚠️ WA_NUMBER not set in .env");
            return;
          }
          hasRequestedPairing = true;
          var code = await sock.requestPairingCode(WA_NUMBER);
          var pairingMsg = "🔐 *PAIRING CODE WHATSAPP*\n\n"
            + "Nomor: " + WA_NUMBER + "\n"
            + "Kode: `" + code + "`\n\n"
            + "*CARA:*\n"
            + "1. Buka WhatsApp di HP\n"
            + "2. Ketuk ⋮ (3 titik) > Perangkat Tertaut\n"
            + "3. Ketuk \"Hubungkan Perangkat\"\n"
            + "4. *Ketik kode ini:* `" + code + "`\n\n"
            + "⏳ Kode berlaku 5 menit!\n"
            + "❌ Kalau tetap ditolak, kirim perintah /warepair";

          logger.info("═══════════════════════════════════");
          logger.info("✅ PAIRING CODE: " + code);
          logger.info("📱 Untuk nomor: " + WA_NUMBER);
          logger.info("═══════════════════════════════════");

          if (typeof onPairingCodeCallback === "function") {
            onPairingCodeCallback(pairingMsg, code);
          }
          return; // Success, exit
        } catch (pairErr) {
          hasRequestedPairing = false;
          logger.warn("⚠️ Pairing attempt " + (i+1) + "/" + attempts + " failed: " + pairErr.message);
          if (i < attempts - 1) {
            await new Promise(function(r) { setTimeout(r, delay); });
          }
        }
      }
      logger.error("❌ All pairing attempts failed. Use /warepair to retry.");
    }

    // Start pairing after a delay to let socket initialize
    setTimeout(function() {
      requestPairingWithRetry(3, 5000);
    }, 5000);

    // ── Connection updates ──
    sock.ev.on("connection.update", async function(update) {
      var { connection, lastDisconnect } = update;

      if (connection === "open") {
        isConnected = true;
        logger.info("✅ WhatsApp connected!");
      }

      if (connection === "close") {
        isConnected = false;
        var statusCode = lastDisconnect?.error?.output?.statusCode;
        var isLoggedOut = statusCode === DisconnectReason.loggedOut;

        logger.info("❌ WhatsApp disconnected (code: " + statusCode + ")");

        if (isLoggedOut) {
          // Auto-clean auth folder on logout, restart fresh next time
          hasRequestedPairing = false;
          logger.warn("⚠️ WhatsApp logged out. Auto-cleaning auth...");
          try {
            fs.rmSync(AUTH_FOLDER, { recursive: true, force: true });
            logger.info("✅ Auth folder cleaned. Next start will request new pairing.");
          } catch (e) {
            logger.warn("Failed to clean auth folder: " + e.message);
          }
        } else {
          logger.info("🔄 Reconnecting WhatsApp in 5 seconds...");
          setTimeout(function() {
            startWhatsApp();
          }, 5000);
        }
      }
    });

    // ── Handle messages ──
    sock.ev.on("messages.upsert", async function(upsert) {
      var messages = upsert.messages;
      if (!messages || messages.length === 0) return;

      for (var i = 0; i < messages.length; i++) {
        var msg = messages[i];

        // Skip own messages
        if (msg.key && msg.key.fromMe) continue;

        var text = extractMessageText(msg);
        if (!text) continue;

        var remoteJid = msg.key.remoteJid;
        var sender = msg.pushName || formatJid(remoteJid);

        var messageData = {
          remoteJid: remoteJid,
          sender: sender,
          text: text,
          timestamp: msg.messageTimestamp
            ? new Date(msg.messageTimestamp * 1000).toISOString()
            : new Date().toISOString(),
          isGroup: remoteJid ? remoteJid.endsWith("@g.us") : false,
        };

        messageStore.push(messageData);

        // Keep store at max 500 messages
        if (messageStore.length > 500) {
          messageStore = messageStore.slice(-500);
        }

        logger.info("[WA] From: " + sender + " | " + text.substring(0, 100));

        // Notify via callback
        if (typeof onMessageCallback === "function") {
          onMessageCallback(messageData);
        }
      }
    });

  } catch (err) {
    logger.error("WhatsApp init error: " + err.message);
    logger.error(err.stack);
  } finally {
    isConnecting = false;
  }
}

/**
 * Force re-pair (clean auth + restart)
 */
async function rePair() {
  logger.info("🔄 Re-pairing WhatsApp...");
  await stopWhatsApp();
  try {
    fs.rmSync(AUTH_FOLDER, { recursive: true, force: true });
    logger.info("✅ Auth folder cleaned.");
  } catch (e) {
    logger.warn("Clean auth error: " + e.message);
  }
  hasRequestedPairing = false;
  startWhatsApp();
}

/**
 * Send a WhatsApp message
 */
async function sendMessage(jid, text) {
  if (!sock) throw new Error("WhatsApp tidak terhubung");
  if (!isConnected) throw new Error("WhatsApp sedang tidak terkoneksi");
  await sock.sendMessage(jid, { text: String(text) });
}

/**
 * Get WhatsApp connection status
 */
function getStatus() {
  return {
    connected: isConnected,
    connecting: isConnecting,
    messagesStored: messageStore.length,
    chatsCount: getAllChats().length,
    phoneNumber: WA_NUMBER || "Not set",
  };
}

/**
 * Stop WhatsApp connection
 */
async function stopWhatsApp() {
  isConnected = false;
  isConnecting = false;
  if (sock) {
    try { sock.end(); } catch (e) { /* ignore */ }
    sock = null;
  }
}

module.exports = {
  startWhatsApp,
  stopWhatsApp,
  rePair,
  sendMessage,
  getRecentMessages,
  getAllChats,
  formatJid,
  setOnMessageCallback,
  setOnPairingCodeCallback,
  getStatus,
};
