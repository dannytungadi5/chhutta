// record.mjs — one real run, saved once, replayed for free afterwards.
// Needs SARVAM_API_KEY. Writes demo/cache/<fixture>.json and prints what it spent.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyse } from '../pipeline.mjs';
import { explain } from '../adapters/sarvam/llm.js';
import { spentSoFar } from '../adapters/sarvam/guard.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureId = process.argv[2] || 'demo-household';
const fixtures = JSON.parse(fs.readFileSync(path.join(here, '../fixtures/statements.json'), 'utf8'));
const fixture = fixtures.find((f) => f.id === fixtureId);
if (!fixture) {
  console.error('no such fixture: ' + fixtureId);
  process.exit(1);
}

const before = spentSoFar();
const { plan, signalsUsed } = await analyse(fixture.sms.join('\n'), { explainWith: explain });

const explanations = {};
for (const c of plan.cancels) if (c.line) explanations[c.merchant] = c.line;

const cache = {
  fixture: fixtureId,
  at: new Date().toISOString(),
  sms: fixture.sms,
  monthlyTotal: plan.monthlyTotal,
  explanations,
  signalsUsed,
  spentRupees: Number((spentSoFar() - before).toFixed(3)),
};
fs.mkdirSync(path.join(here, 'cache'), { recursive: true });
fs.writeFileSync(path.join(here, 'cache', fixtureId + '.json'), JSON.stringify(cache, null, 2) + '\n');
console.log('wrote demo/cache/' + fixtureId + '.json');
console.log('signals used: ' + signalsUsed);
console.log('spent this run: Rs ' + cache.spentRupees);
