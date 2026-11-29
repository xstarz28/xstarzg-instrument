// XStarZG Instrument — screener mandiri, tanpa dependensi & tanpa API key.
//
// KUOTA: skrip ini tidak pernah memanggil /api/* milik project Pages (0 request).
// Semua data dari feed publik Binance: 1x /api/v3/ticker/24hr + 1x /api/v3/klines
// per instrumen. Per run: 1 + TOP_PAIRS(60) = 61 request ke Binance, 0 ke Cloudflare.
// Per hari (cron 15 menit = 96 run): ±5.856 request ke Binance, 0 ke /api/*.
// Loop per instrumen hanya ke feed publik (server-side, GitHub Actions) — bukan dari browser.
import fs from 'node:fs/promises';
import path from 'node:path';

const HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
const TOP_PAIRS = 60; // jumlah pair USDT terlikuid yang dianalisis
const MIN_QUOTE_VOLUME = 5e6; // likuiditas minimum 24 jam (USDT)

const OUT_DIR = path.join(process.cwd(), 'data');
const OUT_FILE = path.join(OUT_DIR, 'screener.json');
const NOTIFIED_FILE = path.join(OUT_DIR, 'notified.json');

async function getJson(pathname) {
  let lastErr = null;
  for (const host of HOSTS) {
    try {
      const res = await fetch(host + pathname, {
        headers: { 'User-Agent': 'XStarZG-Instrument/1.0' },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error('Feed tidak terjangkau: ' + (lastErr && lastErr.message));
}

const emaSeries = (values, period) => {
  const k = 2 / (period + 1);
  let prev = values[0];
  return values.map((v, i) => {
    prev = i === 0 ? v : v * k + prev * (1 - k);
    return prev;
  });
};

const rsiLast = (closes, period = 14) => {
  if (closes.length <= period) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / period / (loss / period));
};

const atrPctLast = (candles, period = 14) => {
  const slice = candles.slice(-(period + 1));
  let sum = 0;
  let n = 0;
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i];
    const p = slice[i - 1];
    sum += Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c));
    n++;
  }
  const close = candles[candles.length - 1].c;
  return close > 0 && n ? ((sum / n) / close) * 100 : 0;
};

async function klines(symbol, interval = '1h', limit = 150) {
  const rows = await getJson(`/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  return rows
    .map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }))
    .filter((c) => c.c > 0);
}

function analyze(symbol, quote, candles) {
  const closes = candles.map((c) => c.c);
  const price = closes[closes.length - 1];
  const ema20 = emaSeries(closes, 20).pop();
  const ema50 = emaSeries(closes, 50).pop();
  const rsi = rsiLast(closes);
  const atrPct = atrPctLast(candles);

  const avgVol = candles.slice(-21, -1).reduce((s, c) => s + c.v, 0) / 20 || 1;
  const volSpike = candles[candles.length - 1].v / avgVol;

  const last20 = candles.slice(-20);
  const hi20 = Math.max(...last20.map((c) => c.h));
  const lo20 = Math.min(...last20.map((c) => c.l));
  const rangePos = hi20 > lo20 ? (price - lo20) / (hi20 - lo20) : 0.5;

  const trendUp = ema20 > ema50 && price > ema20;
  const trendDown = ema20 < ema50 && price < ema20;

  let score = 50;
  score += trendUp ? 14 : trendDown ? -14 : 0;

  if (rsi >= 55 && rsi <= 70) score += 10;
  else if (rsi >= 30 && rsi < 45) score += 6;
  else if (rsi > 75 || rsi < 25) score -= 8;

  score += Math.min(10, Math.max(-5, (volSpike - 1) * 10));
  score += rangePos > 0.8 ? 8 : rangePos < 0.2 ? 6 : 0;
  score += atrPct >= 0.6 && atrPct <= 6 ? 8 : -4;

  return {
    symbol,
    price,
    change24h: quote.change24h,
    quoteVolume: quote.quoteVolume,
    rsi: Math.round(rsi * 10) / 10,
    atrPct: Math.round(atrPct * 100) / 100,
    volSpike: Math.round(volSpike * 100) / 100,
    rangePos: Math.round(rangePos * 100),
    score: Math.max(0, Math.min(100, Math.round(score))),
    bias: trendUp ? 'LONG' : trendDown ? 'SHORT' : 'NEUTRAL',
  };
}

async function notifyTop(rows) {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  const chat = process.env.TELEGRAM_CHAT_ID || '';
  if (!token || !chat) return; // notifikasi opsional

  let state = {};
  try {
    state = JSON.parse(await fs.readFile(NOTIFIED_FILE, 'utf8'));
  } catch (_) {}

  const day = new Date().toISOString().slice(0, 10);
  const fresh = rows.filter((r) => r.score >= 82 && state[r.symbol] !== day).slice(0, 5);
  if (!fresh.length) return;

  const text = '🎯 <b>XStarZG Instrument — Top Setup</b>\n\n' +
    fresh
      .map(
        (r) =>
          `<b>${r.symbol}</b> • skor ${r.score} • ${r.bias}\n` +
          `Harga ${r.price} • 24J ${r.change24h.toFixed(2)}% • RSI ${r.rsi} • ATR ${r.atrPct}%`
      )
      .join('\n\n');

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chat,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });

  if (!res.ok) {
    console.error('Telegram gagal:', res.status, await res.text());
    return;
  }

  fresh.forEach((r) => { state[r.symbol] = day; });
  await fs.writeFile(NOTIFIED_FILE, JSON.stringify(state, null, 2));
}

async function main() {
  console.log('Screening dimulai…');

  const tickers = await getJson('/api/v3/ticker/24hr');
  const pairs = tickers
    .filter((t) => t.symbol.endsWith('USDT') && Number(t.quoteVolume) >= MIN_QUOTE_VOLUME)
    .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume))
    .slice(0, TOP_PAIRS);

  const rows = [];
  for (const t of pairs) {
    try {
      const candles = await klines(t.symbol);
      if (candles.length < 60) continue;
      rows.push(
        analyze(
          t.symbol,
          {
            change24h: Number(t.priceChangePercent) || 0,
            quoteVolume: Number(t.quoteVolume) || 0,
          },
          candles
        )
      );
    } catch (err) {
      console.warn('lewati', t.symbol, err.message);
    }
    await new Promise((r) => setTimeout(r, 120)); // ±8 request/detik, aman dari rate limit
  }

  rows.sort((a, b) => b.score - a.score);

  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.writeFile(
    OUT_FILE,
    JSON.stringify(
      { generatedAt: new Date().toISOString(), source: 'BINANCE', count: rows.length, rows },
      null,
      2
    )
  );

  console.log('Selesai:', rows.length, 'instrumen →', OUT_FILE);
  await notifyTop(rows);
}

main().catch((err) => {
  console.error('ERROR:', err.message);
  process.exit(1);
});
