// _worker.js — the two Sarvam routes for the live site, as one file.
// Cloudflare Pages runs this in front of the static files: /api/* goes to Sarvam,
// everything else falls through to index.html and landing.html.
//
// The key is a Pages secret named SARVAM_API_KEY (Settings → Variables and Secrets).
// It is read from env at request time and never reaches the page.
//
// Upload this file next to index.html and landing.html, at the root of the deploy.

const STT_URL = 'https://api.sarvam.ai/speech-to-text';
const TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
const MAX_CHARS = 400;

// The two speech routes spend real money on every call, so they carry a budget:
// a per-source rate limit, a daily call count and a daily rupee ceiling, all
// set from the environment. Nothing here needs a database; the counters live in
// the colo cache, which is enough to stop a script from draining the account.
export const LIMIT_DEFAULTS = { perMinute: 6, dailyCalls: 200, dailyRupees: 25 };

export function limitsFrom(env = {}) {
  const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    perMinute: num(env.CHHUTTA_RATE_PER_MINUTE, LIMIT_DEFAULTS.perMinute),
    dailyCalls: num(env.CHHUTTA_DAILY_CALLS, LIMIT_DEFAULTS.dailyCalls),
    dailyRupees: num(env.CHHUTTA_DAILY_RUPEES, LIMIT_DEFAULTS.dailyRupees),
  };
}

// What one call is expected to cost, in rupees, from Sarvam's list prices:
// speech to text is about half a rupee a minute, text to speech about three
// rupees per 1,500 characters.
export function priceOf(kind, { chars = 0, seconds = 60 } = {}) {
  if (kind === 'transcribe') return 0.51 * Math.max(1, Math.ceil(seconds / 60));
  return Math.max(0.01, (chars / 1500) * 3);
}

const pad = (n) => String(n).padStart(2, '0');
const dayStamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const minuteStamp = (d) => `${dayStamp(d)}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;

/**
 * Decide whether this call may go ahead, and count it if so.
 * `store` needs get(key) and set(key, value, ttlSeconds); the worker uses the
 * colo cache and the local server uses a Map, so the rules are tested once.
 */
export async function budgetCheck({ store, now = new Date(), source = 'unknown', kind, chars = 0, seconds = 60, limits }) {
  const cost = priceOf(kind, { chars, seconds });
  const minuteKey = `rl:${source}:${minuteStamp(now)}`;
  const callsKey = `calls:${dayStamp(now)}`;
  const rupeesKey = `rupees:${dayStamp(now)}`;

  const [minuteHits, calls, rupees] = await Promise.all([store.get(minuteKey), store.get(callsKey), store.get(rupeesKey)]);

  if (Number(minuteHits || 0) >= limits.perMinute) {
    return {
      allowed: false,
      status: 429,
      retryAfter: 60,
      message: 'Too many voice requests from here in a minute. Wait a moment and try again, or paste your messages instead.',
    };
  }
  if (Number(calls || 0) >= limits.dailyCalls) {
    return {
      allowed: false,
      status: 429,
      retryAfter: 3600,
      message: 'The voice allowance for today is used up. Paste your messages instead; reading pasted text works without it.',
    };
  }
  if (Number(rupees || 0) + cost > limits.dailyRupees) {
    return {
      allowed: false,
      status: 429,
      retryAfter: 3600,
      message: 'The voice budget for today is used up. Paste your messages instead; reading pasted text works without it.',
    };
  }

  await Promise.all([
    store.set(minuteKey, Number(minuteHits || 0) + 1, 120),
    store.set(callsKey, Number(calls || 0) + 1, 90000),
    store.set(rupeesKey, Number(rupees || 0) + cost, 90000),
  ]);
  return { allowed: true, cost };
}

// A Map that forgets, for the local server and for tests.
export function memoryStore() {
  const map = new Map();
  return {
    async get(key) {
      const hit = map.get(key);
      if (!hit) return null;
      if (hit.expires < Date.now()) {
        map.delete(key);
        return null;
      }
      return hit.value;
    },
    async set(key, value, ttlSeconds = 60) {
      map.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
    },
  };
}

// The colo cache, which every request in this data centre can read.
function cacheStore() {
  const cache = caches.default;
  const keyOf = (key) => new Request(`https://chhutta.internal/${key}`);
  return {
    async get(key) {
      const hit = await cache.match(keyOf(key));
      if (!hit) return null;
      const n = Number(await hit.text());
      return Number.isFinite(n) ? n : null;
    },
    async set(key, value, ttlSeconds = 60) {
      await cache.put(
        keyOf(key),
        new Response(String(value), { headers: { 'cache-control': `max-age=${ttlSeconds}` } }),
      );
    },
  };
}

function sourceOf(request) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
  return String(ip).split(',')[0].trim();
}

async function guard(request, env, kind, detail) {
  const limits = limitsFrom(env);
  const verdict = await budgetCheck({ store: cacheStore(), source: sourceOf(request), kind, ...detail, limits });
  if (verdict.allowed) return null;
  return json(
    { error: verdict.message, retry_after: verdict.retryAfter },
    verdict.status,
    { 'retry-after': String(verdict.retryAfter) },
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/transcribe' && request.method === 'POST') {
      const type = request.headers.get('content-type') || '';
      if (!/^audio\/|octet-stream/i.test(type)) return json({ error: 'Send an audio clip.' }, 415);
      const clip = await request.clone().arrayBuffer().catch(() => null);
      if (!clip || !clip.byteLength) return json({ error: 'That clip was empty.' }, 400);
      // A clip we are going to refuse anyway must not eat the day's allowance:
      // the size check comes before the meter, not after it.
      if (clip.byteLength > MAX_AUDIO_BYTES) return json({ error: 'That clip is too long. Keep it under a minute.' }, 413);
      const blocked = await guard(request, env, 'transcribe', { seconds: Math.max(1, Math.ceil(clip.byteLength / 32000)) });
      if (blocked) return blocked;
      return transcribe(request, env);
    }
    if (url.pathname === '/api/read' && request.method === 'POST') {
      const body = await request.clone().json().catch(() => ({}));
      const chars = typeof body.text === 'string' ? body.text.trim().length : 0;
      // A malformed request is answered before it is metered: it costs nothing
      // upstream, so it must not eat the day's allowance either.
      if (!chars) return json({ error: 'Send the message you want read out.' }, 400);
      const blocked = await guard(request, env, 'read', { chars });
      if (blocked) return blocked;
      return readOut(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};

async function transcribe(request, env) {
  const key = env.SARVAM_API_KEY;
  if (!key) return json({ error: 'Reading a voice note is not set up on this deployment. Paste your messages instead.' }, 503);

  const type = request.headers.get('content-type') || '';
  if (!/^audio\/|octet-stream/i.test(type)) return json({ error: 'Send an audio clip.' }, 415);

  const body = await request.arrayBuffer();
  if (!body.byteLength) return json({ error: 'That clip was empty.' }, 400);
  if (body.byteLength > MAX_AUDIO_BYTES) return json({ error: 'That clip is too long. Keep it under a minute.' }, 413);

  const form = new FormData();
  form.append('file', new Blob([body], { type: type.split(';')[0] || 'audio/webm' }), 'voice.webm');
  form.append('model', 'saaras:v4');
  // unknown: Saaras works out the language itself. translit: back in Latin letters,
  // the only form the parser on the page can read.
  form.append('language_code', env.CHHUTTA_LANG || 'unknown');
  form.append('mode', env.CHHUTTA_STT_MODE || 'translit');

  let res;
  try {
    res = await fetch(STT_URL, { method: 'POST', headers: { 'api-subscription-key': key }, body: form });
  } catch {
    return json({ error: 'Sarvam did not answer. Try again, or paste your messages.' }, 504);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return json({ error: 'Sarvam could not read that clip. Paste your messages instead.', upstream: res.status }, 502);
  return json({ text: data.transcript || '', language: data.language_code || '' });
}

async function readOut(request, env) {
  const key = env.SARVAM_API_KEY;
  if (!key) return json({ error: 'Reading a message out loud is not set up on this deployment.' }, 503);

  const body = await request.json().catch(() => ({}));
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, MAX_CHARS) : '';
  if (!text) return json({ error: 'Send the message you want read out.' }, 400);
  // The page says which language it is showing; the voice follows it.
  const lang = /^[a-z]{2}-[A-Z]{2}$/.test(String(body.lang || '')) ? String(body.lang) : 'en-IN';

  let res;
  try {
    res = await fetch(TTS_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ text, language_code: lang, speaker: 'shubh_enhi_ads', model: 'bulbul:v4-flash' }),
    });
  } catch {
    return json({ error: 'Sarvam did not answer. Try again in a moment.' }, 504);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return json({ error: 'Sarvam could not read that out just now.', upstream: res.status }, 502);
  const audio = data?.audios?.[0];
  if (!audio) return json({ error: 'No audio came back.' }, 502);
  return json({ audio, model: 'bulbul:v4-flash', chars: text.length });
}

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}
