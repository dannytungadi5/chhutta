// eval/i18n-unit.mjs — the Hindi build has to say the same numbers as the English one.
import fs from 'node:fs';
import { t, fill, LANGS, isLang, speechLangOf } from '../core/i18n.js';
import { parseStatements } from '../core/parse.js';
import { detectCandidates, findDateClash } from '../core/detect.js';
import { decide } from '../core/decide.js';
import { buildPlan } from '../core/plan.js';

let pass = 0;
let fail = 0;
function check(name, ok, extra = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
}

const fixtures = JSON.parse(fs.readFileSync(new URL('../fixtures/statements.json', import.meta.url)));
const TODAY = '2026-12-28';

check('languages: English is the default and Hindi is offered', LANGS[0].id === 'en' && LANGS.some((l) => l.id === 'hi'));
check('languages: speech language follows the choice', speechLangOf('hi') === 'hi-IN' && speechLangOf('en') === 'en-IN');
check('languages: an unknown code falls back to English', !isLang('fr') && speechLangOf('fr') === 'en-IN');

// Every English key has a Hindi template, and the placeholders match.
const en = await import('../core/i18n.js').then((m) => m.t('en', '__keys__') === '__keys__');
const keys = [
  'head.leaks', 'head.leaksOne', 'head.none', 'head.kept', 'head.year', 'undo.moved', 'undo.button',
  'share.button', 'share.line', 'share.lineOne', 'cancel.text', 'cancel.textDated', 'cancel.firm',
  'card.copy', 'card.listen', 'card.tick', 'chip.check', 'chip.due', 'tag.leak', 'tag.chosen',
  'row.remind', 'chosen.keep', 'chosen.kept', 'chosen.promote', 'note.empty', 'note.noMic',
];
let missing = [];
let placeholderMismatch = [];
for (const key of keys) {
  const hi = t('hi', key, {});
  if (hi === key || !hi) missing.push(key);
  const enPh = (t('en', key, {}) || '').match(/\{(\w+)\}/g) || [];
  const hiPh = (hi || '').match(/\{(\w+)\}/g) || [];
  if (enPh.slice().sort().join() !== hiPh.slice().sort().join()) placeholderMismatch.push(key);
}
check('hindi: every checked key has a Hindi template', missing.length === 0, missing.join(','));
check('hindi: placeholders match the English template', placeholderMismatch.length === 0, placeholderMismatch.join(','));
check('fill: values are inserted, not translated', fill('{amount} a year', { amount: '₹27,204' }) === '₹27,204 a year');

function planFor(text, lang) {
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);
  const { flagged, dropped } = decide(candidates, new Map());
  return buildPlan({ flagged, dropped, charges, dateClash: findDateClash(charges), today: TODAY, lang });
}

const demo = fixtures.find((f) => f.id === 'demo-household').sms.join('\n');
const english = planFor(demo, 'en');
const hindi = planFor(demo, 'hi');

check('hindi: the same number as English', hindi.monthlyTotal === english.monthlyTotal && hindi.monthlyTotal === 2267, `${hindi.monthlyTotal} vs ${english.monthlyTotal}`);
check('hindi: the same cards', hindi.cancels.length === english.cancels.length, `${hindi.cancels.length} vs ${english.cancels.length}`);
check('hindi: the same dates', hindi.cancels.every((c, i) => c.nextDate === english.cancels[i].nextDate), JSON.stringify(hindi.cancels.map((c) => c.nextDate)));
check('hindi: the same merchant names', hindi.cancels.every((c, i) => c.merchant === english.cancels[i].merchant), JSON.stringify(hindi.cancels.map((c) => c.merchant)));

const hiCard = hindi.cancels.find((c) => /netflix/i.test(c.merchant));
const enCard = english.cancels.find((c) => /netflix/i.test(c.merchant));
check('hindi: the cancellation message is in Hindi', /[\u0900-\u097F]/.test(hiCard.preparedText), hiCard.preparedText.slice(0, 40));
check('hindi: the second message is in Hindi', /[\u0900-\u097F]/.test(hiCard.preparedTextFirm), hiCard.preparedTextFirm.slice(0, 40));
check('hindi: the merchant name is left alone', hiCard.preparedText.includes('NETFLIX'), hiCard.preparedText.slice(0, 60));
check('hindi: the amount in the message is the same', (hiCard.preparedText.match(/[\d,]+/) || [])[0] === (enCard.preparedText.match(/[\d,]+/) || [])[0], `${(hiCard.preparedText.match(/[\d,]+/) || [])[0]}`);
check('english: the message is still English', !/[\u0900-\u097F]/.test(enCard.preparedText), enCard.preparedText.slice(0, 40));

// No English left in the Hindi report: the amount suffix and the sentence end.
check('hindi: the amount suffix is not English', !/\/mo\b/.test(t('hi', 'amount.perMonth', { amount: '\u20b91,499' })) && /\/mo\b/.test(t('en', 'amount.perMonth', { amount: '\u20b91,499' })), t('hi', 'amount.perMonth', { amount: '\u20b91,499' }));
check('hindi: the dated row debit label is Hindi', /[\u0900-\u097F]/.test(t('hi', 'amount.debit', { amount: '\u20b9350' })), t('hi', 'amount.debit', { amount: '\u20b9350' }));

// Every string the page marks for translation has a Hindi version.
const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const used = [...page.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
const missingHi = used.filter((k) => !/[\u0900-\u097F]/.test(t('hi', k)) && t('hi', k) === t('en', k));
check("page: every marked string has a Hindi version", used.length > 20 && missingHi.length === 0, missingHi.join(", "));

// Names that only a screen reader reads are translated too: the language
// picker, the tab list, the microphone button and the Listen button.
const a11yKeys = ['a11y.lang', 'a11y.tabs', 'a11y.speak', 'a11y.listen'];
const a11yBad = a11yKeys.filter((k) => !/[\u0900-\u097F]/.test(t('hi', k)) || t('hi', k) === t('en', k));
check('hindi: the screen-reader names are Hindi', a11yBad.length === 0, a11yBad.join(', '));
const pageA11y = [...page.matchAll(/data-i18n-(aria|title)="([^"]+)"/g)].map((m) => m[2]);
check('page: every aria or title hook has a Hindi version', pageA11y.length >= 3 && pageA11y.every((k) => /[\u0900-\u097F]/.test(t('hi', k))), pageA11y.join(', '));

// The label on a dated bill is built in the reader's language, not glued on in English.
check('hindi: the expected label is in Hindi', /[\u0900-\u097F]/.test(t('hi', 'label.expected', { rough: 'x' })) && !/expected/.test(t('hi', 'label.expected', { rough: 'x' })), t('hi', 'label.expected', { rough: 'x' }));
check('hindi: the possible-amount label is in Hindi', !/\/mo\b/.test(t('hi', 'amount.possible', { amount: '\u20b91,499' })), t('hi', 'amount.possible', { amount: '\u20b91,499' }));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
