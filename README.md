# XStarZG Instrument — Screener

Screener instrumen kripto (Binance USDT) yang **sepenuhnya statis**: tidak ada server, tidak ada database, tidak ada Cloudflare Functions/D1/R2, tanpa API key. Biaya Rp0.

## Cara kerja

```
GitHub Actions (cron tiap 15 menit)
        │  ambil harga publik Binance (tanpa API key)
        ▼
scripts/screener.mjs → data/screener.json → commit ke repo
        │
        ▼
GitHub Pages (statis) → index.html membaca data/screener.json
```

## Struktur

| File | Fungsi |
| --- | --- |
| `index.html` | Tampilan web (baca `data/screener.json`, filter & sortir di browser) |
| `scripts/screener.mjs` | Mesin screener, tanpa dependensi |
| `.github/workflows/screener.yml` | Penjadwal otomatis (cron 15 menit + tombol manual) |
| `data/screener.json` | Hasil screening (dihasilkan & di-commit oleh Actions) |

## Jalankan manual di komputer

Butuh Node.js 22.

```bash
node scripts/screener.mjs     # membuat data/screener.json
npx --yes serve . -l 4173     # lalu buka http://localhost:4173
```

## Online-kan

Halaman ini murni statis (HTML + JSON), jadi bisa dilayani dari project Pages XStarZG yang sudah ada — **tidak perlu host atau domain baru**. Rujukan domain tidak ditanam di file mana pun: `index.html` memakai path relatif `data/screener.json`, sehingga pindah host tidak mengubah kode.

1. Salin `index.html` + `data/screener.json` ke folder publik project Pages tersebut (mis. `public/instrument/`).
2. Aktifkan sumber deploy statis yang sudah dipakai project itu, lalu jalankan workflow **XStarZG Instrument Screener** sekali untuk mengisi data pertama.
3. Buka alamat kanonik project disusul path folder tadi (mis. `/instrument/`).

Domain kanonik tetap satu — ikuti aturan proyek (rujukan domain hanya di `public/index.html`, `public/sitemap.xml`, `public/robots.txt`, `tests/startup-and-seo.test.mjs`). Jangan menambah host kedua di repo ini.

## Kuota

| Bagian | Request |
| --- | --- |
| `index.html` (browser) | 0 ke `/api/*`. 1 file statis / 60 detik, hanya saat tab terlihat, tanpa cache-buster |
| `scripts/screener.mjs` (Actions) | 61 request/run ke feed publik Binance, 0 ke Cloudflare |
| Per hari | ±5.856 request ke Binance, 0 ke `/api/*` |

## Notifikasi Telegram (opsional)

1. Chat `@BotFather` → `/newbot` → simpan token.
2. Kirim satu pesan ke bot, buka `https://api.telegram.org/bot<TOKEN>/getUpdates` → ambil `chat.id`.
3. Repo → **Settings → Secrets and variables → Actions** → tambah `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID`.

Kalau secret kosong, screener tetap jalan — hanya notifikasi yang dilewati (skor ≥ 82, satu pesan per simbol per hari).

## Catatan

- Bukan real-time tick: data diperbarui tiap 15 menit (batas cron GitHub).
- Screener memilih kandidat, bukan sinyal entry. Entry/SL/TP tetap dari XStarZG Analysis.
- Bukan saran finansial. Risiko sepenuhnya milik trader.
