// stt.js — read spoken bank messages instead of typing them.
// POST https://api.sarvam.ai/speech-to-text (multipart), model saaras:v4.
import { call } from './client.js';

export async function transcribe(fileBuffer, { language = 'hi-IN', filename = 'messages.wav' } = {}) {
  const form = new FormData();
  form.append('file', new Blob([fileBuffer]), filename);
  form.append('model', 'saaras:v4');
  form.append('language_code', language);
  const seconds = Number(process.env.CHHUTTA_AUDIO_SECONDS || 60);
  const json = await call('/speech-to-text', {
    body: form,
    estimateKind: 'saaras:v4',
    estimateAmount: seconds / 60,
  });
  return { text: json.transcript || '', language: json.language_code || language };
}
