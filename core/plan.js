// plan.js — turn findings into one decision the person can act on today.
// No date that has already passed is ever shown as a "next charge".
import { monthlyEquivalent } from './detect.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86400000;

export function pretty(iso) {
  if (!iso) return '';
  const [y, mo, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[mo - 1]} ${y}`;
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
function rough(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const part = d <= 10 ? 'early' : d <= 20 ? 'mid' : 'late';
  return `${part} ${MONTHS[m - 1]} ${y}`;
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
export function nextChargeFor(cand, today) {
  const dated = cand.charges.filter((c) => c && c.date);
  const announced = dated
    .filter((c) => c.upcoming && c.date > today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const past = dated.filter((c) => c.date <= today).sort((a, b) => b.date.localeCompare(a.date));
  const last = past[0] || dated.slice().sort((a, b) => a.date.localeCompare(b.date))[0] || null;

  if (announced) {
    return {
      nextDate: announced.date,
      isEstimate: false,
      lastDate: last ? last.date : null,
      when: `Next charge ${pretty(announced.date)}.`,
      textAnchor: { date: announced.date, upcoming: true },
    };
  }

  if (last && cand.cadence) {
    let expected = stepForward(last.date, cand.cadence);
    for (let guard = 0; expected <= today && guard < 240; guard++) {
      expected = stepForward(expected, cand.cadence);
    }
    return {
      nextDate: expected,
      isEstimate: true,
      lastDate: last.date,
      when: `Last charge ${pretty(last.date)}. Next expected ${rough(expected)}, estimated from the pattern.`,
      textAnchor: { date: last.date, upcoming: false },
    };
  }

  return {
    nextDate: null,
    isEstimate: false,
    lastDate: last ? last.date : null,
    when: last ? `Last charge ${pretty(last.date)}.` : '',
    textAnchor: last ? { date: last.date, upcoming: false } : null,
  };
}

export function buildPlan({ flagged, dropped, charges, dateClash, explanations, today = localToday() }) {
  const cancels = flagged.slice(0, 3).map((c) => {
    const next = nextChargeFor(c, today);
    return {
      kind: 'cancel',
      merchant: cleanName(c.merchant),
      rupeesPerMonth: Math.round(monthlyEquivalent(c)),
      nextDate: next.nextDate,
      nextIsEstimate: next.isEstimate,
      lastDate: next.lastDate,
      when: next.when,
      why: c.reasons[0] || 'keeps charging you',
      line: explanations && explanations.get ? explanations.get(c.key) || null : null,
      preparedText: cancellationText(cleanName(c.merchant), next.textAnchor),
    };
  });

  const committed = dropped.filter((d) => d.committed).map((d) => ({
    merchant: cleanName(d.merchant),
    rupeesPerMonth: Math.round(monthlyEquivalent(d)),
  }));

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

  const monthlyTotal = flagged.reduce((sum, c) => sum + monthlyEquivalent(c), 0);

  return {
    headline: flagged.length
      ? `${rupees(monthlyTotal)} a month leaves without asking`
      : 'No leaks found in what you gave us',
    monthlyTotal: Math.round(monthlyTotal),
    cancels,
    moves,
    committed,
    counts: { flagged: flagged.length, committed: committed.length, charges: charges.length },
    reminder: buildIcs(cancels, today),
  };
}

function cleanName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function cancellationText(merchant, anchor) {
  if (!anchor || !anchor.date) {
    return `Cancel my ${merchant} subscription. Stop all future debits on my card and UPI mandate, and confirm the cancellation in writing.`;
  }
  const label = anchor.upcoming ? 'scheduled charge' : 'last charge';
  return `Cancel my ${merchant} subscription (${label} ${pretty(anchor.date)}). Stop all future debits on my card and UPI mandate, and confirm the cancellation in writing. Please also tell me the final billing date.`;
}

/** Reminders land a few days before the charge, never in the past. */
function buildIcs(cancels, today) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const events = [];
  let i = 0;
  for (const c of cancels) {
    if (!c.nextDate) continue;
    const lead = c.nextIsEstimate ? 3 : 2;
    let day = addDays(c.nextDate, -lead);
    if (day <= today) day = addDays(today, 1);
    const d = day.replace(/-/g, '');
    const what = c.nextIsEstimate ? `Cancel ${c.merchant} before the next charge (expected)` : `Cancel ${c.merchant} before it charges`;
    events.push([
      'BEGIN:VEVENT',
      `UID:chhutta-cancel-${i}@chhutta.app`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${d}`,
      `SUMMARY:${what}`,
      'DESCRIPTION:Prepared message is in your Chhutta report.',
      'END:VEVENT',
    ].join('\r\n'));
    i++;
  }
  if (!events.length) return null;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//chhutta//report//EN', ...events, 'END:VCALENDAR'].join('\r\n');
}
