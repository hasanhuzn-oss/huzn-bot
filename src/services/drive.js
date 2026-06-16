const { google } = require("googleapis");
const fs = require("fs");
const path = require("path");
const xlsx = require("xlsx");
const mammoth = require("mammoth");
const logger = require("../logger");

const CREDENTIALS_PATH = path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS || "cfg/google-credentials.json");
const SCOPES = ["https://www.googleapis.com/auth/drive.readonly"];

let driveAvailable = false;

function checkCredentials() {
  try {
    if (fs.existsSync(CREDENTIALS_PATH)) {
      const content = fs.readFileSync(CREDENTIALS_PATH, "utf8");
      const json = JSON.parse(content);
      driveAvailable = !!(json.client_email && json.private_key);
      if (driveAvailable) {
        logger.info("Google Drive credentials: VALID");
      } else {
        logger.warn("Google Drive credentials: INVALID (missing client_email or private_key)");
      }
    } else {
      driveAvailable = false;
      logger.warn("Google Drive credentials: FILE NOT FOUND at " + CREDENTIALS_PATH);
    }
  } catch (err) {
    driveAvailable = false;
    logger.warn("Google Drive credentials: ERROR - " + err.message);
  }
  return driveAvailable;
}

function getAuthClient() {
  const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
  return new google.auth.GoogleAuth({ credentials, scopes: SCOPES });
}

async function listFiles(folderId, maxFiles) {
  if (!checkCredentials()) {
    throw new Error("Google Drive tidak terkonfigurasi. Pastikan file cfg/google-credentials.json ada dan valid.");
  }
  if (!maxFiles) maxFiles = 20;
  const auth = getAuthClient();
  const drive = google.drive({ version: "v3", auth });
  let query = "trashed = false";
  if (folderId) query += " and '" + folderId + "' in parents";
  const response = await drive.files.list({
    q: query,
    pageSize: maxFiles,
    fields: "files(id, name, mimeType, modifiedTime)",
    orderBy: "modifiedTime desc",
  });
  return response.data.files;
}

async function readFileContent(fileId, fileName, mimeType) {
  if (!checkCredentials()) {
    throw new Error("Google Drive tidak terkonfigurasi.");
  }
  const auth = getAuthClient();
  const drive = google.drive({ version: "v3", auth });

  if (mimeType === "application/vnd.google-apps.spreadsheet") {
    const response = await drive.files.export(
      { fileId, mimeType: "text/csv" },
      { responseType: "text" }
    );
    return { type: "spreadsheet", content: response.data.substring(0, 3000) };
  }

  if (mimeType === "application/vnd.google-apps.document") {
    const response = await drive.files.export(
      { fileId, mimeType: "text/plain" },
      { responseType: "text" }
    );
    return { type: "document", content: response.data.substring(0, 3000) };
  }

  if (mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" || fileName.endsWith(".xlsx")) {
    const response = await drive.files.get(
      { fileId, alt: "media" },
      { responseType: "arraybuffer" }
    );
    const workbook = xlsx.read(Buffer.from(response.data));
    let content = "";
    workbook.SheetNames.slice(0, 3).forEach(function(sheetName) {
      const sheet = workbook.Sheets[sheetName];
      const csv = xlsx.utils.sheet_to_csv(sheet);
      content += "[Sheet: " + sheetName + "]\n" + csv.substring(0, 1000) + "\n\n";
    });
    return { type: "excel", content: content.substring(0, 3000) };
  }

  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || fileName.endsWith(".docx")) {
    const response = await drive.files.get(
      { fileId, alt: "media" },
      { responseType: "arraybuffer" }
    );
    const result = await mammoth.extractRawText({ buffer: Buffer.from(response.data) });
    return { type: "word", content: result.value.substring(0, 3000) };
  }

  if (mimeType === "text/plain") {
    const response = await drive.files.get(
      { fileId, alt: "media" },
      { responseType: "text" }
    );
    return { type: "text", content: response.data.substring(0, 3000) };
  }

  return { type: "unsupported", content: null };
}

async function searchFiles(query) {
  if (!checkCredentials()) {
    throw new Error("Google Drive tidak terkonfigurasi.");
  }
  const auth = getAuthClient();
  const drive = google.drive({ version: "v3", auth });
  const response = await drive.files.list({
    q: "name contains '" + query + "' and trashed = false",
    pageSize: 10,
    fields: "files(id, name, mimeType, modifiedTime)",
    orderBy: "modifiedTime desc",
  });
  return response.data.files;
}

// Initial check
checkCredentials();

module.exports = { listFiles, readFileContent, searchFiles, checkCredentials };
