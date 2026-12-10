# HuZn Bot

HuZn Bot adalah proyek bot Telegram berbasis Node.js untuk eksperimen asisten pribadi dengan beberapa layanan AI dan utilitas produktivitas.

> Status: kode dan konfigurasi tersedia di repositori, tetapi kesiapan operasional, integrasi layanan, dan deployment harus diuji pada lingkungan yang memiliki kredensial yang valid.

## Gambaran fitur

Berdasarkan implementasi yang ada di `src/`:

- Percakapan AI melalui Groq, dengan fallback ke SambaNova dan Gemini pada jalur tertentu.
- Riwayat percakapan berbasis penyimpanan file.
- Perintah pengelolaan tugas.
- Pencarian web melalui DuckDuckGo.
- Integrasi Google Drive untuk daftar, pencarian, dan pembacaan file.
- Penerimaan dan analisis file yang didukung.
- Pembuatan dokumen PDF dan spreadsheet Excel.
- Integrasi WhatsApp melalui Baileys.
- Endpoint pemeriksaan kesehatan pada `/` dan `/health`.

Ketersediaan setiap fitur bergantung pada konfigurasi, kredensial, dependensi eksternal, dan pengujian aktual. Daftar ini bukan pernyataan bahwa seluruh integrasi sedang aktif.

## Struktur utama

| Path | Fungsi |
|---|---|
| `src/index.js` | Entry point bot, command handler, polling Telegram, dan HTTP health endpoint |
| `src/handlers/` | Handler pesan |
| `src/services/` | Integrasi AI, sesi, tugas, Drive, pencarian web, dan WhatsApp |
| `src/health-check.js` | Pemeriksaan konfigurasi dasar dan token Telegram |
| `src/logger.js` | Logging aplikasi |
| `cfg/config.json` | Konfigurasi bot, model, sesi, logging, dan tugas |
| `render.yaml` | Deklarasi layanan untuk Render |
| `ecosystem.config.js` | Konfigurasi proses PM2 |

## Persiapan lokal

Persyaratan awal:
- Node.js dan npm yang kompatibel dengan dependensi proyek.
- Token Telegram Bot.
- API key penyedia AI yang ingin digunakan.
- Kredensial Google Cloud jika fitur Google Drive digunakan.

Langkah umum:

1. Clone repositori.
2. Jalankan `npm install`.
3. Siapkan variabel lingkungan yang diperlukan.
4. Siapkan kredensial Google Drive jika dibutuhkan.
5. Jalankan `npm start`.

Perintah yang tersedia:

| Perintah | Kegunaan |
|---|---|
| `npm start` | Menjalankan bot |
| `npm run dev` | Menjalankan nodemon untuk pengembangan |
| `npm run health` | Memeriksa beberapa variabel lingkungan dan token Telegram |
| `npm run pm2` | Menjalankan konfigurasi PM2 |

## Konfigurasi lingkungan

Kode merujuk pada beberapa variabel berikut (kebutuhannya bergantung pada fitur dan jalur eksekusi):

- `TELEGRAM_BOT_TOKEN`
- `ALLOWED_USER_ID`
- `GROQ_API_KEY`
- `SAMBANOVA_API_KEY`
- `GEMINI_API_KEY`
- `GOOGLE_APPLICATION_CREDENTIALS`
- `WA_NUMBER`
- `PORT`
- `LOG_LEVEL`

Nama model dan beberapa opsi tambahan juga dapat dibaca dari environment, seperti `GROQ_MODEL`, `SAMBANOVA_MODEL`, dan `GEMINI_MODEL`.

Jangan menaruh token, API key, file kredensial, nomor pribadi, atau data sensitif di Git. Gunakan environment variables atau secret manager milik platform deployment. Pastikan file kredensial Google tidak ikut di-commit.

## Deployment

Repositori menyertakan `render.yaml` untuk deklarasi layanan Render. Konfigurasi tersebut meminta environment variables dan menggunakan endpoint `/health`.

Sebelum deployment:
- Pastikan seluruh environment variables sesuai dengan jalur kode yang benar-benar digunakan.
- Pastikan endpoint health check merespons sesuai harapan.
- Uji polling Telegram agar tidak ada dua instance aktif yang memakai token bot yang sama.
- Uji integrasi eksternal secara terpisah.
- Periksa biaya, batas penggunaan, dan kebijakan penyedia layanan.

## Catatan keamanan dan pemeliharaan

- Akses bot dibatasi melalui `ALLOWED_USER_ID`; jangan menganggap pembatasan ini menggantikan pengamanan token dan server.
- File yang dikirim ke bot dapat diunduh dan diproses oleh aplikasi. Hindari mengirim dokumen rahasia sebelum alur penyimpanan dan penghapusannya dipastikan.
- Data sesi dan tugas disimpan secara lokal pada filesystem aplikasi. Persistensi data dapat berbeda ketika memakai platform hosting.
- Tinjau isi `cfg/config.json` sebelum repositori dibagikan secara publik. Hindari menyimpan profil pribadi atau informasi pekerjaan yang tidak perlu di konfigurasi yang dapat dibaca publik.
- Lakukan audit dependensi dan pengujian integrasi secara berkala.

## Batasan dokumentasi

README ini menjelaskan struktur dan perilaku yang terlihat dari source code. README ini tidak menyatakan bahwa bot sudah berjalan 24/7, seluruh API aktif, integrasi WhatsApp/Drive berhasil, atau deployment produksi telah tervalidasi.
