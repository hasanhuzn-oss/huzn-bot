const config = require("../../cfg/config.json");
const logger = require("../logger");
const fs = require("fs");
const path = require("path");

// ── File-based session persistence ──
const SESSION_FILE = path.resolve("./data/sessions.json");

// In-memory session store: { userId: { history: [], lastActive: timestamp } }
const sessions = new Map();

/**
 * Load sessions from disk on startup
 */
function loadSessionsFromDisk() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      const raw = fs.readFileSync(SESSION_FILE, "utf8");
      const data = JSON.parse(raw);
      let loaded = 0;
      for (const [userId, session] of Object.entries(data)) {
        // Skip expired sessions
        const ttl = config.session.ttl_ms || 7200000;
        if (Date.now() - session.lastActive > ttl) continue;
        sessions.set(parseInt(userId), session);
        loaded++;
      }
      logger.info(`Loaded ${loaded} active sessions from disk`);
    }
  } catch (err) {
    logger.warn("Failed to load sessions from disk: " + err.message);
  }
}

/**
 * Save all sessions to disk
 */
function saveSessionsToDisk() {
  try {
    const obj = {};
    for (const [userId, session] of sessions) {
      obj[userId] = session;
    }
    const dir = path.dirname(SESSION_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SESSION_FILE, JSON.stringify(obj), "utf8");
  } catch (err) {
    logger.warn("Failed to save sessions to disk: " + err.message);
  }
}

// Auto-save sessions every 60 seconds
let autoSaveInterval = null;
function startAutoSave() {
  if (autoSaveInterval) return;
  autoSaveInterval = setInterval(saveSessionsToDisk, 60000);
  // Unref so it doesn't keep the process alive
  if (autoSaveInterval.unref) autoSaveInterval.unref();
}

function stopAutoSave() {
  if (autoSaveInterval) {
    clearInterval(autoSaveInterval);
    autoSaveInterval = null;
  }
}

// Load sessions on module init
loadSessionsFromDisk();
startAutoSave();

/**
 * Ambil session user, buat baru jika belum ada
 */
function getSession(userId) {
  const now = Date.now();

  if (sessions.has(userId)) {
    const session = sessions.get(userId);

    // Cek TTL — hapus jika sudah expired
    if (now - session.lastActive > config.session.ttl_ms) {
      sessions.delete(userId);
      logger.info(`Session expired and cleared for user ${userId}`);
      return createSession(userId);
    }

    session.lastActive = now;
    return session;
  }

  return createSession(userId);
}

function createSession(userId) {
  const session = { history: [], lastActive: Date.now() };
  sessions.set(userId, session);
  logger.info(`New session created for user ${userId}`);
  return session;
}

/**
 * Tambahkan exchange ke history session
 */
function addToHistory(userId, userMessage, botReply) {
  const session = getSession(userId);

  session.history.push({
    role: "user",
    parts: [{ text: userMessage }],
  });

  session.history.push({
    role: "model",
    parts: [{ text: botReply }],
  });

  // Trim history jika melebihi batas
  const maxPairs = config.session.max_history_length;
  const maxEntries = maxPairs * 2;
  if (session.history.length > maxEntries) {
    session.history = session.history.slice(
      session.history.length - maxEntries
    );
    logger.info(`History trimmed for user ${userId}`);
  }
}

/**
 * Reset history session user
 */
function clearSession(userId) {
  sessions.delete(userId);
  saveSessionsToDisk();
  logger.info(`Session manually cleared for user ${userId}`);
}

/**
 * Statistik session aktif (untuk health check)
 */
function getStats() {
  return {
    active_sessions: sessions.size,
    user_ids: Array.from(sessions.keys()),
  };
}

// Save on process exit (SIGINT/SIGTERM handled by index.js gracefulShutdown)
process.on("exit", saveSessionsToDisk);

module.exports = { getSession, addToHistory, clearSession, getStats };
