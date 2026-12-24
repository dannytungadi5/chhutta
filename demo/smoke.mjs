// smoke.mjs — the three cheap checks that prove each adapter really works.
// Run once with a key: node demo/smoke.mjs [audio-file]
// Prints what each call returned and what it cost.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStatements } from '../core/parse.js';
import { detectCandidates } from '../core/detect.js';
import { leakProbability } from '../adapters/sarvam/prism.js';
import { explain } from '../adapters/sarvam/llm.js';
import { transcribe } from '../adapters/sarvam/stt.js';
import { speak } from '../adapters/sarvam/tts.js';
import { spentSoFar, CAP_RUPEES } from '../adapters/sarvam/guard.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.join(here, '../fixtures/statements.json'), 'utf8'));
const demo = fixtures.find((f) => f.id === 'demo-household');
const finding = detectCandidates(parseStatements(demo.sms.join('\n')))[0];

const results = [];
const start = spentSoFar();

async function step(name, fn) {
  const before = spentSoFar();
  try {
    const value = await fn();
    results.push({ name, ok: true, value, rupees: Number((spentSoFar() - before).toFixed(4)) });
  } catch (err) {
    results.push({ name, ok: false, error: String(err.message || err), rupees: Number((spentSoFar() - before).toFixed(4)) });
  }
}

await step('prism', async () => {
  const p = await leakProbability(finding);
  if (p == null) throw new Error('no probability in the response');
  return p;
});

await step('105b', async () => explain(finding));

await step('tts', async () => {
  const out = await speak('Chhutta found three charges you never chose.');
  return { model: out.model, bytes: out.audio.length };
});

const audio = process.argv[2];
if (audio && fs.existsSync(audio)) {
  await step('saaras', async () => {
    const out = await transcribe(fs.readFileSync(audio), { language: process.env.CHHUTTA_LANG || 'hi-IN', filename: path.basename(audio) });
    if (!out.text) throw new Error('empty transcript');
    return out.text.slice(0, 120);
  });
} else {
  results.push({ name: 'saaras', ok: null, value: 'skipped: pass an audio file to test speech input' });
}

for (const r of results) {
  const mark = r.ok === true ? 'ok  ' : r.ok === null ? 'skip' : 'FAIL';
  console.log(mark + ' ' + r.name.padEnd(7) + ' ' + (r.ok === false ? r.error : JSON.stringify(r.value)) + '  (Rs ' + r.rupees + ')');
}
console.log('\nspent this run: Rs ' + (spentSoFar() - start).toFixed(3) + ' of the Rs ' + CAP_RUPEES + ' cap, Rs ' + spentSoFar().toFixed(2) + ' total');
