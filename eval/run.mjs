// eval/run.mjs — precision and recall over the fixtures. No network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseStatements, normalizeMerchant } from '../core/parse.js';
import { detectCandidates, findDateClash } from '../core/detect.js';
import { decide } from '../core/decide.js';
import { buildPlan } from '../core/plan.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.join(here, '../fixtures/statements.json'), 'utf8'));

export function analyse(text, signals = new Map()) {
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);
  const { flagged, dropped } = decide(candidates, signals);
  const plan = buildPlan({ flagged, dropped, charges, dateClash: findDateClash(charges) });
  return { charges, candidates, flagged, dropped, plan };
}

let pass = 0;
let fail = 0;
const rows = [];

for (const f of fixtures) {
  const text = f.sms.join('\n');
  const { flagged, dropped, plan } = analyse(text);
  const got = flagged.map((x) => x.key).sort();
  const want = [...f.expected.leaks].map(normalizeMerchant).sort();
  const committedGot = dropped.filter((d) => d.committed).map((d) => d.key).sort();
  const committedWant = [...f.expected.committed].map(normalizeMerchant).sort();

  const leaksOk = JSON.stringify(got) === JSON.stringify(want);
  const committedOk = JSON.stringify(committedGot) === JSON.stringify(committedWant);
  const ok = leaksOk && committedOk;
  ok ? pass++ : fail++;
  rows.push({ id: f.id, ok, got, want, committedGot, committedWant, monthly: plan.monthlyTotal });
}

// aggregate precision / recall
let tp = 0, fp = 0, fn = 0;
for (const r of rows) {
  for (const k of r.got) (r.want.includes(k) ? tp++ : fp++);
  for (const k of r.want) if (!r.got.includes(k)) fn++;
}
const precision = tp + fp ? tp / (tp + fp) : 1;
const recall = tp + fn ? tp / (tp + fn) : 1;

for (const r of rows) {
  const mark = r.ok ? 'ok  ' : 'FAIL';
  console.log(`${mark} ${r.id.padEnd(18)} leaks=${JSON.stringify(r.got)}${r.ok ? '' : ' want=' + JSON.stringify(r.want)} monthly=\u20b9${r.monthly}`);
  if (!r.ok && JSON.stringify(r.committedGot) !== JSON.stringify(r.committedWant)) {
    console.log(`     committed=${JSON.stringify(r.committedGot)} want=${JSON.stringify(r.committedWant)}`);
  }
}
console.log(`\nprecision ${(precision * 100).toFixed(1)}%  recall ${(recall * 100).toFixed(1)}%  fixtures ${rows.length}`);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
