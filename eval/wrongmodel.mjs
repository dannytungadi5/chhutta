// eval/wrongmodel.mjs — the model is allowed to be wrong. The product must stay safe.
// Two failure modes: a model that says "leak" to everything, and a model that returns junk.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStatements } from '../core/parse.js';
import { detectCandidates } from '../core/detect.js';
import { decide } from '../core/decide.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.join(here, '../fixtures/statements.json'), 'utf8'));

let fail = 0;

function flaggedKeys(text, signals) {
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);
  const { flagged } = decide(candidates, signals);
  return flagged.map((c) => c.key).sort();
}

for (const f of fixtures) {
  const text = f.sms.join('\n');
  const rulesOnly = flaggedKeys(text, new Map());

  // 1. Model says yes to everything.
  const yesToAll = new Map();
  for (const c of detectCandidates(parseStatements(text))) yesToAll.set(c.key, { leak: 0.99, p: 0.99 });
  const withYes = flaggedKeys(text, yesToAll);
  if (JSON.stringify(withYes) !== JSON.stringify(rulesOnly)) {
    console.log(`FAIL ${f.id}: a yes-to-everything model changed the answer`);
    fail++;
  }

  // 2. Model returns junk instead of a probability.
  const junk = new Map();
  for (const c of detectCandidates(parseStatements(text))) junk.set(c.key, 'maybe?');
  const withJunk = flaggedKeys(text, junk);
  if (JSON.stringify(withJunk) !== JSON.stringify(rulesOnly)) {
    console.log(`FAIL ${f.id}: junk from the model changed the answer`);
    fail++;
  }
}

console.log(fail ? `${fail} failed` : `${fixtures.length * 2} passed, 0 failed`);
process.exit(fail ? 1 : 0);
