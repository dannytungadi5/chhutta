// eval/plan-unit.mjs — checks on the plan itself: every finding gets a card, the
// number equals the cards, and a calendar file only ever holds future dates.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseStatements } from '../core/parse.js';
import { detectCandidates, findDateClash } from '../core/detect.js';
import { decide } from '../core/decide.js';
import { buildPlan, remindersIcs } from '../core/plan.js';

const fixtures = JSON.parse(fs.readFileSync(new URL('../fixtures/statements.json', import.meta.url)));
const TODAY = '2026-12-28';
// A fixed clock, so the alarm-time checks do not depend on when the suite runs.
const NOW = new Date('2026-12-28T08:00:00');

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
// The event sits on the debit and the alarm fires two days before it (three for
// an estimate), so the phone rings on the day the row promised.
const starts = [...ics.matchAll(/DTSTART;VALUE=DATE:(\d{4})(\d{2})(\d{2})/g)].map((m) => `${m[1]}-${m[2]}-${m[3]}`);
const datedList = items.filter((i) => i.date).map((i) => i.date);
check('calendar: every event starts on its own debit', starts.every((d, i) => d === datedList[i]), `${starts.join(',')} vs ${datedList.join(',')}`);
// The alarm is an absolute time: 09:00 on the day it is due, so an all-day
// event does not ring at midnight where nobody sees it.
// The stamp is UTC with a Z, as RFC 5545 requires for an absolute TRIGGER. The
// expected value is derived the same way: local 09:00 on the alarm day, then UTC.
const alarmStamps = [...ics.matchAll(/TRIGGER;VALUE=DATE-TIME:(\d{8}T\d{6}Z)/g)].map((m) => m[1]);
const plusDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const utcStamp = (iso) => new Date(`${iso}T09:00:00`).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const wantAlarms = items
  .filter((i) => i.date)
  .map((i) => plusDays(i.date, -(i.isEstimate ? 3 : 2)))
  .filter((day) => new Date(`${day}T09:00:00`).getTime() > NOW.getTime())
  .map((day) => utcStamp(day));
check('calendar: the alarm lands at local 09:00, written in UTC', alarmStamps.length === wantAlarms.length && alarmStamps.every((s, i) => s === wantAlarms[i]), `${alarmStamps.join(',')} vs ${wantAlarms.join(',')}`);
check('calendar: every alarm stamp is UTC', alarmStamps.length > 0 && alarmStamps.every((s) => /Z$/.test(s)), alarmStamps.join(','));
// A debit whose alarm day has already gone gets no alarm at all.
const lateOne = remindersIcs([{ merchant: 'PRIME VIDEO', date: '2026-12-29', isEstimate: false }], TODAY, NOW) || '';
check('calendar: an alarm that cannot arrive is not exported', lateOne.includes('BEGIN:VEVENT') && !lateOne.includes('BEGIN:VALARM'), lateOne.split('\r\n').slice(0, 6).join(' | '));
const inTime = remindersIcs([{ merchant: 'NETFLIX', date: '2027-01-10', isEstimate: false }], TODAY, NOW) || '';
check('calendar: a debit far enough out still gets its alarm', inTime.includes(`TRIGGER;VALUE=DATE-TIME:${utcStamp('2027-01-08')}`) && inTime.includes('DTSTART;VALUE=DATE:20270110'), inTime.split('\r\n').slice(0, 8).join(' | '));
// A reminder due today is still useful before nine in the morning, and not after.
const dueToday = { merchant: 'SPOTIFY', date: '2026-12-30', isEstimate: false };
const beforeNine = remindersIcs([dueToday], TODAY, new Date('2026-12-28T08:30:00')) || '';
const afterNine = remindersIcs([dueToday], TODAY, new Date('2026-12-28T09:30:00')) || '';
check('calendar: a reminder due today before 09:00 is kept', beforeNine.includes(`TRIGGER;VALUE=DATE-TIME:${utcStamp('2026-12-28')}`), beforeNine.split('\r\n').slice(0, 8).join(' | '));
check('calendar: the same reminder after 09:00 is dropped', !afterNine.includes('BEGIN:VALARM') && afterNine.includes('BEGIN:VEVENT'), afterNine.split('\r\n').slice(0, 8).join(' | '));
check('calendar: empty list makes no file', remindersIcs([], TODAY) === null);

// The sample on the landing page has to stay true to the sample report.
const demo = planFor(fixtures.find((f) => f.id === 'demo-household').sms.join('\n'));
check('landing sample still reads 2,267', demo.monthlyTotal === 2267, String(demo.monthlyTotal));
check('landing sample still reads 3 leaks', demo.cancels.length === 3, String(demo.cancels.length));


// The money on a card is the price that applies now, not the middle of the
// history: a fee that crept up to 269 is 269, and a 2-rupee trial that became
// 299 is 299, not the average of the two.
const creep = planFor(fixtures.find((f) => f.id === 'fee-creep').sms.join('\n'));
check('fee creep: the card shows the latest price', creep.cancels[0] && creep.cancels[0].rupeesPerMonth === 269, String(creep.cancels[0] && creep.cancels[0].rupeesPerMonth));
check('fee creep: the card says the price went up', !!(creep.cancels[0] && /went up from/.test(creep.cancels[0].priceNote || '')), creep.cancels[0] && creep.cancels[0].priceNote);

const trial = planFor(fixtures.find((f) => f.id === 'trial-to-paid').sms.join('\n'));
check('trial: the card shows the full price, not the average', trial.cancels[0] && trial.cancels[0].rupeesPerMonth === 299, String(trial.cancels[0] && trial.cancels[0].rupeesPerMonth));
check('trial: the card says the price rose from the trial price', !!(trial.cancels[0] && /2/.test(trial.cancels[0].priceNote || '')), trial.cancels[0] && trial.cancels[0].priceNote);

// One charge does not prove a monthly bill. The card says so rather than
// claiming a rhythm the messages never showed.
const one = planFor(fixtures.find((f) => f.id === 'upcoming-mandate').sms.join('\n'));
check('one announced charge: the card is marked as unproven', !!(one.cancels[0] && one.cancels[0].unproven), String(one.cancels[0] && one.cancels[0].unproven));
check('one announced charge: the card says so in words', !!(one.cancels[0] && /One charge so far/.test(one.cancels[0].unprovenNote || '')), one.cancels[0] && one.cancels[0].unprovenNote);
check('proven monthly pattern: not marked unproven', !(demo.cancels.find((c) => c.merchant.toLowerCase() === 'netflix') || {}).unproven);


// A bill that jumped from 199 to 649 is the same bill, priced at 649 now.
const jump = planFor(fixtures.find((f) => f.id === 'price-jump').sms.join('\n'));
check('price jump: still one bill', jump.cancels.length === 1, `${jump.cancels.length}`);
check('price jump: priced at the latest amount', jump.cancels[0] && jump.cancels[0].rupeesPerMonth === 649, String(jump.cancels[0] && jump.cancels[0].rupeesPerMonth));
check('price jump: the card says the price went up', !!(jump.cancels[0] && /went up from/.test(jump.cancels[0].priceNote || '')), jump.cancels[0] && jump.cancels[0].priceNote);
check('price jump: a proven monthly bill is not flagged unproven', !(jump.cancels[0] || {}).unproven);

// The same messages pasted twice are still one set of charges.
const dup = planFor(fixtures.find((f) => f.id === 'double-paste').sms.join('\n'));
check('double paste: one card', dup.cancels.length === 1, `${dup.cancels.length}`);
check('double paste: three charges, not six', /charged 3 times/.test(dup.cancels[0] && dup.cancels[0].why || ''), dup.cancels[0] && dup.cancels[0].why);
check('double paste: total is one bill', dup.monthlyTotal === 649, String(dup.monthlyTotal));

// Card alert wording: "spent on your HDFC Bank Card at SPOTIFY".
const cardAlert = planFor(fixtures.find((f) => f.id === 'card-alert').sms.join('\n'));
check('card alert: the merchant is read from spent on', /^spotify$/i.test((cardAlert.cancels[0] || {}).merchant || ''), (cardAlert.cancels[0] || {}).merchant);

// The dated row is one debit, so it carries that debit, not the month.
const weekly = planFor([
  'Rs.350.00 debited from A/c XX4412 on 01-12-26 to ZEPTO via UPI. Ref 881001.',
  'Rs.350.00 debited from A/c XX4412 on 08-12-26 to ZEPTO via UPI. Ref 881002.',
  'Rs.350.00 debited from A/c XX4412 on 15-12-26 to ZEPTO via UPI. Ref 881003.',
  'Rs.350.00 debited from A/c XX4412 on 22-12-26 to ZEPTO via UPI. Ref 881004.',
].join('\n'));
check('weekly: the card shows the month', weekly.cancels[0] && weekly.cancels[0].rupeesPerMonth === 1516, String(weekly.cancels[0] && weekly.cancels[0].rupeesPerMonth));
check('weekly: the dated row shows the debit', weekly.upcoming[0] && weekly.upcoming[0].amount === 350, JSON.stringify(weekly.upcoming[0] && weekly.upcoming[0].amount));


// Each payment rail says where the switch is, in words the reader can follow.
const railCases = [
  ['rail-play', 'play', 'Play Store'],
  ['rail-apple', 'apple', 'iPhone'],
  ['rail-si', 'si', 'bank'],
  ['upcoming-mandate', 'upi-autopay', 'GPay'],
];
for (const [id, wantId, wantWord] of railCases) {
  const plan = planFor(fixtures.find((f) => f.id === id).sms.join('\n'));
  const card = plan.cancels[0] || {};
  check(`rail: ${id} says where to switch it off`, (card.rail || {}).id === wantId && new RegExp(wantWord, 'i').test((card.rail || {}).chip || ''), JSON.stringify(card.rail));
}
const merchantRail = planFor(fixtures.find((f) => f.id === 'three-subs').sms.join('\n'));
check('rail: a plain merchant bill falls back to the merchant', merchantRail.cancels.every((c) => c.rail && c.rail.id === 'merchant'), JSON.stringify(merchantRail.cancels.map((c) => c.rail.id)));

// The evidence behind a card is the bank lines themselves.
const withEvidence = planFor(fixtures.find((f) => f.id === 'three-subs').sms.join('\n'));
const ev = withEvidence.cancels[0] && withEvidence.cancels[0].evidence;
check('evidence: every card carries its bank lines', Array.isArray(ev) && ev.length >= 1 && !!ev[0].raw && typeof ev[0].amount === 'number', JSON.stringify(ev && ev[0]));

// A second message for when the first is ignored.
const firm = (withEvidence.cancels[0] || {}).preparedTextFirm || '';
check('second message: it follows up on the first', /Following up on my request/.test(firm), firm.slice(0, 50));
check('second message: it names what happens next', /block the mandate/.test(firm));
check('second message: the first message is still the default', !/Following up/.test(withEvidence.cancels[0].preparedText));

// The calendar file carries a day-before alarm on every event.
const cal2 = remindersIcs(withEvidence.cancels.map((c) => ({ merchant: c.merchant, date: c.nextDate, isEstimate: c.nextIsEstimate })), TODAY) || '';
const calEvents = cal2.split('BEGIN:VEVENT').length - 1;
const alarms = cal2.split('BEGIN:VALARM').length - 1;
check('calendar: one alarm per event that still has time', calEvents > 0 && alarms <= calEvents, `${alarms} alarms for ${calEvents} events`);
check('calendar: every alarm is an absolute UTC stamp', !/TRIGGER:-P/.test(cal2) && (cal2.match(/TRIGGER;VALUE=DATE-TIME:\d{8}T\d{6}Z/g) || []).length === alarms, (cal2.match(/TRIGGER[^\r\n]*/g) || []).join(','));

// The same file built where the reader lives in India has to say 03:30Z, not
// 09:00Z: the alarm is local nine in the morning, converted once.
const istScript = [
  "import('./core/plan.js').then((m) => {",
  "  const ics = m.remindersIcs([{ merchant: 'NETFLIX', date: '2027-01-10', isEstimate: false }], '2026-12-28', new Date('2026-12-28T08:00:00'));",
  "  const line = ics.split(String.fromCharCode(13)).join('').split(String.fromCharCode(10)).find((l) => l.startsWith('TRIGGER'));",
  "  console.log(line);",
  "});",
].join('\n');
const istRun = execFileSync(process.execPath, ['-e', istScript], { cwd: new URL('..', import.meta.url).pathname, env: { ...process.env, TZ: 'Asia/Kolkata' }, encoding: 'utf8' }).trim();
check('calendar: nine in the morning in India is 03:30Z', istRun === 'TRIGGER;VALUE=DATE-TIME:20270108T033000Z', istRun);

// The card must never claim a price that was never charged.
const creepPlan = planFor(fixtures.find((f) => f.id === 'fee-creep').sms.join('\n'));
const creepWhy = (creepPlan.cancels[0] || {}).why || '';
check('price rise: the card never says each', !/\beach\b/.test(creepWhy), creepWhy);
check('price rise: the card names the latest amount', /latest/.test(creepWhy), creepWhy);

// Two charges at different amounts prove neither the rhythm nor the price.
const two = planFor([
  'Rs.2.00 debited from A/c XX4412 on 20-10-26 to HOTSTAR via UPI. Ref 771001.',
  'Rs.299.00 debited from A/c XX4412 on 20-11-26 to HOTSTAR via UPI. Ref 771002.',
].join('\n'));
check('two charges: the card asks the reader to check', !!(two.cancels[0] || {}).unproven, String((two.cancels[0] || {}).unproven));
check('two charges: the note says why', /Two charges/.test(((two.cancels[0] || {}).unprovenNote || '')), (two.cancels[0] || {}).unprovenNote);

// A weekly debit lands more than once in thirty days.
check('weekly: every debit inside 30 days is listed', weekly.upcoming.length >= 4, String(weekly.upcoming.length));
check('weekly: no row lands past the horizon', weekly.upcoming.every((u) => u.date <= '2027-01-27'), JSON.stringify(weekly.upcoming.map((u) => u.date)));
check('weekly: the repeat rows are marked', weekly.upcoming.slice(1).every((u) => u.repeat) && !weekly.upcoming[0].repeat);

// A monthly pattern whose debit is missing from the messages says so.
const gapPlan = planFor([
  'Rs.499.00 debited from A/c XX4412 on 05-10-26 to GAANA via UPI. Ref 661001.',
  'Rs.499.00 debited from A/c XX4412 on 05-11-26 to GAANA via UPI. Ref 661002.',
].join('\n'));
check('missing debit: the card says a message is missing', /No message after/.test(((gapPlan.cancels[0] || {}).missedNote || '')), (gapPlan.cancels[0] || {}).missedNote);

// One big number, with the part that needs checking named on its own line.
check('headline split adds up to the total', fivePlan.provenTotal + fivePlan.checkTotal === fivePlan.monthlyTotal, `${fivePlan.provenTotal} + ${fivePlan.checkTotal} vs ${fivePlan.monthlyTotal}`);

// The number on the landing page has to be the number the sample produces.
const landing = fs.readFileSync(new URL('../landing/index.html', import.meta.url), 'utf8');
const hero = (landing.match(/heroAmount">\u20b9([\d,]+)</) || [])[1];
check('landing: the hero number equals the proven total', !!hero && hero.replace(/,/g, '') === String(demo.provenTotal), `${hero} vs ${demo.provenTotal}`);
check('landing: the potential is named on its own line', /\u20b91,499 more may be leaving/.test(landing), 'missing split line');
check('landing: the unproven card says it may not repeat', /\u20b91,499\/mo if it repeats/.test(landing), 'missing qualifier');

// One reminder per dated debit, so a weekly charge can be ticked per date.
check('weekly: every dated debit has its own identity', new Set(weekly.upcoming.map((u) => u.id)).size === weekly.upcoming.length && weekly.upcoming.every((u) => String(u.id).includes('@')), JSON.stringify(weekly.upcoming.map((u) => u.id)));

// A bill the reader chose carries the same facts as a leak, so promoting it
// keeps its rail and its warning.
check('chosen bills keep the rail and the note', demo.committed.length > 0 && demo.committed.every((c) => c.rail && typeof c.rail.chip === 'string'), JSON.stringify(demo.committed.map((c) => c.rail && c.rail.id)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
