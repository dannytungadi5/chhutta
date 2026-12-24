// plan.js — turn findings into one decision the person can act on today.
import { monthlyEquivalent } from './detect.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function pretty(iso) {
  if (!iso) return '';
  const [y, mo, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}

export function rupees(n) {
  return '\u20b9' + Math.round(n).toLocaleString('en-IN');
}

export function buildPlan({ flagged, dropped, charges, dateClash, explanations }) {
  const cancels = flagged.slice(0, 3).map((c) => {
    const next = c.charges.find((x) => x.upcoming) || c.charges[c.charges.length - 1];
    return {
      kind: 'cancel',
      merchant: cleanName(c.merchant),
      rupeesPerMonth: Math.round(monthlyEquivalent(c)),
      nextDate: next?.date || null,
      why: c.reasons[0] || 'keeps charging you',
      line: explanations && explanations.get ? explanations.get(c.key) || null : null,
      preparedText: cancellationText(cleanName(c.merchant), next),
    };
  });

  const committed = dropped.filter((d) => d.committed).map((d) => ({
    merchant: cleanName(d.merchant),
    rupeesPerMonth: Math.round(monthlyEquivalent(d)),
  }));

  const moves = [];
  if (dateClash) {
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
    reminder: buildIcs(cancels),
  };
}

function cleanName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function cancellationText(merchant, next) {
  if (!next?.date) {
    return `Cancel my ${merchant} subscription. Stop all future debits on my card and UPI mandate, and confirm the cancellation in writing.`;
  }
  const label = next.upcoming ? 'scheduled charge' : 'last charge';
  return `Cancel my ${merchant} subscription (${label} ${pretty(next.date)}). Stop all future debits on my card and UPI mandate, and confirm the cancellation in writing. Please also tell me the final billing date.`;
}

function buildIcs(cancels) {
  const stamp = '20261224T060000Z';
  const events = [];
  cancels.forEach((c, i) => {
    const day = c.nextDate || '2026-12-27';
    const d = day.replace(/-/g, '');
    events.push([
      'BEGIN:VEVENT',
      `UID:chhutta-cancel-${i}@chhutta.app`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${d}`,
      `SUMMARY:Cancel ${c.merchant} before it charges`,
      'DESCRIPTION:Prepared message is in your Chhutta report.',
      'END:VEVENT',
    ].join('\r\n'));
  });
  if (!events.length) return null;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//chhutta//report//EN', ...events, 'END:VCALENDAR'].join('\r\n');
}
