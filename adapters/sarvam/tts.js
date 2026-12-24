// tts.js — the spoken line at the end of a report.
// POST https://api.sarvam.ai/text-to-speech, JSON body, audio comes back base64.
// The API reference lists two models: bulbul:v4-flash and bulbul:v3. A third name is
// tried first only because a price list mentioned it; if the call is rejected we fall back.
import { call } from './client.js';

const MODELS = (process.env.CHHUTTA_TTS_MODELS || 'bulbul:v4-pro,bulbul:v4-flash').split(',').map((m) => m.trim());

export async function speak(text, { language = 'en-IN', speaker = 'shubh_enhi_ads' } = {}) {
  let lastError = null;
  for (const model of MODELS) {
    try {
      const json = await call('/text-to-speech', {
        body: JSON.stringify({ text, language_code: language, speaker, model }),
        headers: { 'content-type': 'application/json' },
        estimateKind: model,
        estimateAmount: text.length,
      });
      const audio = json?.audios?.[0];
      if (!audio) throw new Error('no audio in the response');
      return { model, audio };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('no speech model worked');
}
