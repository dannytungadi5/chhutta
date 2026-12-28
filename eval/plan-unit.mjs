// eval/plan-unit.mjs — checks on the plan itself: every finding gets a card, the
// number equals the cards, and a calendar file only ever holds future dates.
import fs from 'node:fs';
import { parseStatements } from '../core/parse.js';
import { detectCandidates, findDateClash } from '../core/detect.js';
import { decide } from '../core/decide.js';
import { buildPlan, remindersIcs } from '../core/plan.js';

const fixtures = JSON.parse(fs.readFileSync(new URL('../fixtures/statements.json', import.meta.url)));
const TODAY = '2026-12-28';

let pass = 0;
let fail = 0;
function check(name, ok, extra = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
}

function planFor(text) {
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);
  const { flagged, dropped } = decide(candidates, new Map());
  return buildPlan({ flagged, dropped, charges, dateClash: findDateClash(charges), today: TODAY });
}

for (const f of fixtures) {
  const plan = planFor(f.sms.join('\n'));
  const cardSum = plan.cancels.reduce((s, c) => s + c.rupeesPerMonth, 0);
  check(`${f.id}: one card per finding`, plan.cancels.length === plan.counts.flagged, `${plan.cancels.length} cards, ${plan.counts.flagged} findings`);
  check(`${f.id}: total equals the cards`, plan.monthlyTotal === cardSum, `${plan.monthlyTotal} vs ${cardSum}`);
  check(`${f.id}: total is a whole number`, Number.isInteger(plan.monthlyTotal), String(plan.monthlyTotal));
}

// More than three leaks: the old build showed three cards and a total for all of them.
const many = ['three-subs', 'upcoming-mandate', 'trial-to-paid', 'fee-creep']
  .map((id) => fixtures.find((f) => f.id === id).sms.join('\n'))
  .join('\n');
const fivePlan = planFor(many);
check('more than three leaks: a card for each', fivePlan.cancels.length > 3, `${fivePlan.cancels.length} cards`);
check('more than three leaks: total equals the cards', fivePlan.monthlyTotal === fivePlan.cancels.reduce((s, c) => s + c.rupeesPerMonth, 0));

// The dated list never carries a date that has already passed.
const past = fivePlan.upcoming.filter((u) => u.date < TODAY);
check('next 30 days: no past dates', past.length === 0, past.map((p) => p.date).join(','));
const far = fivePlan.upcoming.filter((u) => u.date > '2027-01-27');
check('next 30 days: nothing beyond the horizon', far.length === 0, far.map((p) => p.date).join(','));

// Calendar: one event per dated item, never in the past.
const items = fivePlan.cancels.map((c) => ({ merchant: c.merchant, date: c.nextDate, isEstimate: c.nextIsEstimate }));
const ics = remindersIcs(items, TODAY) || '';
const events = ics.split('BEGIN:VEVENT').length - 1;
const dated = items.filter((i) => i.date).length;
check('calendar: one event per dated leak', events === dated, `${events} events for ${dated} dated`);
const days = [...ics.matchAll(/DTSTART;VALUE=DATE:(\d{4})(\d{2})(\d{2})/g)].map((m) => `${m[1]}-${m[2]}-${m[3]}`);
check('calendar: no event in the past', days.every((d) => d > TODAY), days.join(','));
check('calendar: empty list makes no file', remindersIcs([], TODAY) === null);

// The sample on the landing page has to stay true to the sample report.
const demo = planFor(fixtures.find((f) => f.id === 'demo-household').sms.join('\n'));
check('landing sample still reads 2,267', demo.monthlyTotal === 2267, String(demo.monthlyTotal));
check('landing sample still reads 3 leaks', demo.cancels.length === 3, String(demo.cancels.length));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
