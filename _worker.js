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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/transcribe' && request.method === 'POST') return transcribe(request, env);
    if (url.pathname === '/api/read' && request.method === 'POST') return readOut(request, env);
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

  let res;
  try {
    res = await fetch(TTS_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ text, language_code: 'en-IN', speaker: 'shubh_enhi_ads', model: 'bulbul:v4-flash' }),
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

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
