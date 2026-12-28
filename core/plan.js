// plan.js — turn findings into one decision the person can act on today.
// No date that has already passed is ever shown as a "next charge".
import { monthlyEquivalent } from './detect.js';
import { railOf } from './rail.js';
import { t, monthName } from './i18n.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86400000;

export function pretty(iso, lang = 'en') {
  if (!iso) return '';
  const [y, mo, d] = iso.split('-').map(Number);
  return `${d} ${monthName(lang, mo - 1)} ${y}`;
}

export function rupees(n) {
  return '\u20b9' + Math.round(n).toLocaleString('en-IN');
}

/** Today as YYYY-MM-DD in the reader's own timezone, not UTC. */
export function localToday(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/** "early Jan 2027" — a rough slot, never a precise day. */
function rough(iso, lang = 'en') {
  const [y, m, d] = iso.split('-').map(Number);
  const part = d <= 10 ? 'early' : d <= 20 ? 'mid' : 'late';
  return t(lang, `rough.${part}`, { month: monthName(lang, m - 1), year: y });
}

function stepForward(iso, cadence) {
  if (cadence === 'weekly') return addDays(iso, 7);
  if (cadence === 'yearly') return addDays(iso, 365);
  return addMonths(iso, 1);
}

/**
 * What we can honestly say about the next debit.
 * - a bank message that announces it: a real date.
 * - only a pattern: the last charge plus an estimate, marked as one.
 * - nothing: no date at all.
 */
export function nextChargeFor(cand, today, lang = 'en') {
  const dated = cand.charges.filter((c) => c && c.date);
  const announced = dated
    .filter((c) => c.upcoming && c.date > today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const past = dated.filter((c) => c.date <= today).sort((a, b) => b.date.localeCompare(a.date));
  const last = past[0] || dated.slice().sort((a, b) => a.date.localeCompare(b.date))[0] || null;

  if (announced) {
    return {
      nextDate: announced.date,
      nextAmount: announced.amount,
      isEstimate: false,
      lastDate: last ? last.date : null,
      when: t(lang, 'when.announced', { date: pretty(announced.date, lang) }),
      label: t(lang, 'label.scheduled', { date: pretty(announced.date, lang) }),
      textAnchor: { date: announced.date, upcoming: true },
    };
  }

  if (last && cand.cadence) {
    let expected = stepForward(last.date, cand.cadence);
    let skipped = 0;
    for (let guard = 0; expected <= today && guard < 240; guard++) {
      expected = stepForward(expected, cand.cadence);
      skipped++;
    }
    return {
      nextDate: expected,
      nextAmount: last.amount,
      isEstimate: true,
      lastDate: last.date,
      // The pattern says a debit should have landed and no message shows it.
      missed: skipped > 0,
      when: t(lang, 'when.estimate', { date: pretty(last.date, lang), rough: rough(expected, lang) }),
      label: t(lang, 'label.expected', { rough: rough(expected, lang) }),
      textAnchor: { date: last.date, upcoming: false },
    };
  }

  return {
    nextDate: null,
    nextAmount: last ? last.amount : null,
    isEstimate: false,
    lastDate: last ? last.date : null,
    when: last ? t(lang, 'when.last', { date: pretty(last.date, lang) }) : '',
    label: '',
    textAnchor: last ? { date: last.date, upcoming: false } : null,
  };
}

export function buildPlan({ flagged, dropped, charges, dateClash, explanations, today = localToday(), lang = 'en' }) {
  // Every finding gets a card. The number above them is the sum of those cards,
  // so the total on screen always equals the cards below it.
  const cancels = flagged.map((c) => {
    const next = nextChargeFor(c, today, lang);
    return {
      kind: 'cancel',
      key: c.key,
      merchant: cleanName(c.merchant),
      rupeesPerMonth: Math.round(monthlyEquivalent(c)),
      nextDate: next.nextDate,
      nextAmount: next.nextAmount,
      nextIsEstimate: next.isEstimate,
      nextLabel: next.label,
      lastDate: next.lastDate,
      when: next.when,
      why: whyText(c, lang),
      // What the messages actually prove, said on the card.
      unproven: !!c.unproven,
      unprovenNote: c.unproven
        ? c.count === 1
          ? t(lang, 'note.unprovenOne')
          : c.count === 2 && c.priceRose
            ? t(lang, 'note.unprovenTwo')
            : t(lang, 'note.unprovenMany', { count: c.count })
        : null,
      // A debit the pattern expects but the messages never show.
      missedNote: next.missed ? t(lang, 'note.missed', { date: pretty(next.lastDate, lang) }) : null,
      cadence: c.cadence,
      priceNote: c.priceRose ? t(lang, 'note.priceRose', { first: rupees(c.first), latest: rupees(c.latest) }) : null,
      // Where the money actually runs, and the messages that prove the charge.
      rail: railText(c.charges, lang),
      evidence: evidenceOf(c.charges),
      preparedTextFirm: firmCancellationText(cleanName(c.merchant), today, lang),
      line: explanations && explanations.get ? explanations.get(c.key) || null : null,
      preparedText: cancellationText(cleanName(c.merchant), next.textAnchor, lang),
    };
  });

  // A bill you chose carries the same facts as a leak, so the reader can move
  // one over without the product inventing a second answer.
  const committed = dropped.filter((d) => d.committed).map((d) => {
    const next = nextChargeFor(d, today, lang);
    return {
      kind: 'chosen',
      key: d.key,
      cadence: d.cadence,
      merchant: cleanName(d.merchant),
      rupeesPerMonth: Math.round(monthlyEquivalent(d)),
      nextDate: next.nextDate,
      nextAmount: next.nextAmount,
      nextIsEstimate: next.isEstimate,
      nextLabel: next.label,
      when: next.when,
      why: lang === 'en' ? d.reasons[0] || 'repeats, but you chose it' : whyText(d, lang),
      rail: railText(d.charges, lang),
      unproven: !!d.unproven,
      unprovenNote: d.unproven
        ? d.count === 1
          ? t(lang, 'note.unprovenOne')
          : d.count === 2 && d.priceRose
            ? t(lang, 'note.unprovenTwo')
            : t(lang, 'note.unprovenMany', { count: d.count })
        : null,
      priceNote: d.priceRose ? t(lang, 'note.priceRose', { first: rupees(d.first), latest: rupees(d.latest) }) : null,
      evidence: evidenceOf(d.charges),
      preparedText: cancellationText(cleanName(d.merchant), next.textAnchor, lang),
    };
  });

  const moves = [];
  // A debit that already happened cannot be moved.
  if (dateClash && dateClash.later.date > today) {
    moves.push({
      kind: 'move-date',
      merchant: cleanName(dateClash.later.merchant),
      from: dateClash.later.date,
      toDay: dateClash.suggestedDay,
      why: dateClash.reason,
    });
  }

  const monthlyTotal = cancels.reduce((sum, c) => sum + c.rupeesPerMonth, 0);

  // What the next 30 days hold, dated. Leaks and chosen bills sit side by side
  // because the bank warns about both, and both can be stopped.
  // A weekly debit lands four times in thirty days, so the dated list shows all
  // four instead of quietly showing one. Monthly and yearly land once.
  const horizon = addDays(today, 30);
  const upcoming = [];
  for (const x of [...cancels, ...committed]) {
    if (!x.nextDate || x.nextDate < today) continue;
    let date = x.nextDate;
    let repeat = false;
    for (let guard = 0; date && date <= horizon && guard < 12; guard++) {
      upcoming.push({
        // A reminder belongs to one dated debit, so a weekly charge can be
        // ticked for one date without silencing the rest.
        id: `${x.key}@${date}`,
        key: x.key,
        merchant: x.merchant,
        date,
        amount: x.nextAmount,
        isEstimate: x.nextIsEstimate,
        label: x.nextLabel,
        rupeesPerMonth: x.rupeesPerMonth,
        kind: x.kind,
        repeat,
      });
      repeat = true;
      if (x.cadence === 'weekly') date = addDays(date, 7);
      else if (x.cadence === 'monthly') date = addMonths(date, 1);
      else break;
    }
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));

  // The big number stays one number, but it says how much of it rests on a
  // clear pattern and how much still needs the reader to check the cycle.
  const provenTotal = cancels.filter((c) => !c.unproven).reduce((sum, c) => sum + c.rupeesPerMonth, 0);
  const checkTotal = cancels.filter((c) => c.unproven).reduce((sum, c) => sum + c.rupeesPerMonth, 0);

  return {
    headline: cancels.length
      ? `${rupees(monthlyTotal)} a month leaves without asking`
      : 'No leaks found in what you gave us',
    monthlyTotal,
    provenTotal,
    checkTotal,
    cancels,
    moves,
    committed,
    upcoming,
    counts: { flagged: cancels.length, committed: committed.length, charges: charges.length },
    reminder: remindersIcs(cancels, today),
  };
}

/** The bank lines behind a card, so the reader can check the product's work. */
function evidenceOf(charges = []) {
  return charges.map((c) => ({ date: c.date || '', amount: c.amount, raw: c.raw || '' }));
}

/**
 * The second message: the first one is polite and asks; this one says what
 * happens next if the first is ignored. Still polite, no threats beyond the
 * steps the reader can really take.
 */
function firmCancellationText(merchant, today, lang = 'en') {
  return t(lang, 'cancel.firm', { merchant, date: pretty(today, lang) });
}

/** The reason on a card, in the reader's language, built from the facts. */
function whyText(c, lang) {
  if (lang === 'en') return c.reasons[0] || t('en', 'why.default');
  if (c.cadence === 'monthly') return t(lang, 'why.monthly', { count: c.count, amount: rupees(c.latest) });
  if (c.cadence === 'weekly') return t(lang, 'why.weekly', { count: c.count, amount: rupees(c.latest) });
  if (c.cadence === 'yearly') return t(lang, 'why.yearly', { amount: rupees(c.latest) });
  if (c.count >= 2 && c.first <= 5 && c.latest >= 99) return t(lang, 'why.trial', { first: rupees(c.first), latest: rupees(c.latest) });
  if (c.priceRose) return t(lang, 'why.rose', { first: rupees(c.first), latest: rupees(c.latest) });
  if ((c.charges || []).some((x) => x.upcoming)) return t(lang, 'why.announced');
  if ((c.charges || []).some((x) => x.instrument === 'MANDATE')) return t(lang, 'why.mandate');
  return t(lang, 'why.default');
}

/** The rail chip in the reader's language. */
function railText(charges, lang) {
  const rail = railOf(charges);
  if (lang === 'en') return rail;
  return { id: rail.id, chip: t(lang, `rail.${rail.id}.chip`), where: t(lang, `rail.${rail.id}.where`) };
}

function cleanName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function cancellationText(merchant, anchor, lang = 'en') {
  if (!anchor || !anchor.date) return t(lang, 'cancel.text', { merchant });
  const label = t(lang, anchor.upcoming ? 'cancel.labelUpcoming' : 'cancel.labelLast');
  return t(lang, 'cancel.textDated', { merchant, label, date: pretty(anchor.date, lang) });
}

/**
 * Reminders land a few days before the charge, never in the past.
 * Takes {merchant, date, isEstimate} items, so the report and the dated list
 * build their calendar from the same function.
 */
/**
 * A UID that stays the same for the same merchant and the same charge date, so
 * a second download updates the calendar event instead of adding a duplicate.
 */
function slug(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'bill';
}

export function remindersIcs(items, today = localToday(), now = new Date()) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const events = [];
  for (const c of items || []) {
    const date = c && (c.date || c.nextDate);
    if (!date) continue;
    // The event sits on the debit itself and the alarm fires `lead` days before
    // it, so the day the phone rings is the day the row promised. An estimate
    // gets one extra day of room.
    const lead = c.isEstimate || c.nextIsEstimate ? 3 : 2;
    const alarmDay = addDays(date, -lead);
    const what = c.isEstimate || c.nextIsEstimate ? `Cancel ${c.merchant} before the next charge (expected)` : `Cancel ${c.merchant} before it charges`;
    const lines = [
      'BEGIN:VEVENT',
      `UID:chhutta-${slug(c.merchant)}-${date}@chhutta.app`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${date.replace(/-/g, '')}`,
      `SUMMARY:${what}`,
      'DESCRIPTION:Prepared message is in your Chhutta report.',
    ];
    // The alarm rings at 09:00 local on the day it is due, not at midnight: an
    // all-day event puts a midnight alarm at the top of the night, where nobody
    // sees it. A reminder whose 09:00 has already gone is left out.
    const alarmTime = new Date(`${alarmDay}T09:00:00`);
    if (alarmTime.getTime() > now.getTime()) {
      // RFC 5545 wants an absolute TRIGGER in UTC, so the local 09:00 is
      // converted and written with the Z suffix. A floating stamp would be read
      // as 09:00 UTC by strict clients, which is the wrong hour for everyone.
      const utc = alarmTime.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      lines.push(
        'BEGIN:VALARM',
        `TRIGGER;VALUE=DATE-TIME:${utc}`,
        'ACTION:DISPLAY',
        `DESCRIPTION:${what}`,
        'END:VALARM',
      );
    }
    lines.push('END:VEVENT');
    events.push(lines.join('\r\n'));
  }
  if (!events.length) return null;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//chhutta//report//EN', ...events, 'END:VCALENDAR'].join('\r\n');
}
