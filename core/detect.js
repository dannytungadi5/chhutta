// detect.js — turn charges into candidate leaks. Rules only; deterministic.

const DAY = 86400000;

function daysBetween(a, b) {
  if (!a || !b) return null;
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY);
}

/** Group charges by merchant key. */
export function groupByMerchant(charges) {
  const g = new Map();
  for (const c of charges) {
    if (!c.key) continue;
    if (!g.has(c.key)) g.set(c.key, []);
    g.get(c.key).push(c);
  }
  for (const list of g.values()) list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return g;
}

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Classify a merchant's charge history. Returns a signal with reasons. */
export function classifyMerchant(key, list) {
  const amounts = list.map((c) => c.amount);
  const med = median(amounts);
  // The money the reader sees is the price that applies now, which is the most
  // recent charge, not the middle of the history: a fee that crept up to 269 is
  // 269 today, and a 2-rupee trial that became 299 is 299 today.
  const first = amounts[0];
  const latest = amounts[amounts.length - 1];
  const priceRose = list.length >= 2 && latest > first * 1.05;
  const gaps = [];
  for (let i = 1; i < list.length; i++) {
    const d = daysBetween(list[i - 1].date, list[i].date);
    if (d != null) gaps.push(d);
  }
  const reasons = [];
  let score = 0;
  let cadence = null;

  if (list.length >= 2) {
    const monthly = gaps.filter((g) => g >= 25 && g <= 35).length;
    const weekly = gaps.filter((g) => g >= 6 && g <= 8).length;
    const yearly = gaps.filter((g) => g >= 350 && g <= 380).length;
    const spread = med ? Math.max(...amounts) / Math.min(...amounts) : 1;
    // A bill that rose once is still the same bill: 199, 199, 649 is a price
    // rise, not noise. Amounts may go up and never down.
    const rising = amounts.every((a, i) => i === 0 || a >= amounts[i - 1] * 0.99);

    if (monthly >= 1 && (spread <= 1.15 || rising)) {
      score += 0.55;
      cadence = 'monthly';
      reasons.push(`charged ${list.length} times, latest \u20b9${Math.round(latest)}, monthly`);
    } else if (weekly >= 1 && spread <= 1.15) {
      score += 0.5;
      cadence = 'weekly';
      reasons.push(`charged weekly, ${list.length} times, latest \u20b9${Math.round(latest)}`);
    } else if (yearly >= 1) {
      score += 0.45;
      cadence = 'yearly';
      reasons.push(`charged once a year, about ${Math.round(latest)}`);
    }

    // trial -> paid: small first charge, much bigger later
    if (list.length >= 2 && first <= 5 && latest >= 99) {
      score += 0.55;
      reasons.push(`started at ${first} then rose to ${Math.round(latest)}`);
    }
    // fee creep
    if (list.length >= 3 && priceRose && cadence) {
      score += 0.2;
      reasons.push(`price rose from ${first} to ${latest}`);
    }
  }

  if (list.some((c) => c.upcoming)) {
    score += 0.45;
    reasons.push('announces its next debit before charging');
  }
  if (list.some((c) => c.instrument === 'MANDATE')) {
    score += 0.2;
    reasons.push('bank message names a mandate or autopay');
  }

  return {
    key,
    merchant: list[0].merchant,
    count: list.length,
    median: med,
    first,
    latest,
    priceRose,
    // No gap between two charges means no proven rhythm. The card says so
    // instead of quietly claiming a monthly bill.
    // Two charges at different amounts prove neither the rhythm nor the price.
    unproven: !cadence || (list.length === 2 && priceRose),
    cadence,
    score: Math.min(1, Number(score.toFixed(2))),
    reasons,
    charges: list,
  };
}

/** Monthly-equivalent rupees for a candidate. */
export function monthlyEquivalent(cand) {
  const now = typeof cand.latest === 'number' ? cand.latest : cand.median;
  if (cand.cadence === 'weekly') return now * 4.33;
  if (cand.cadence === 'yearly') return now / 12;
  return now;
}

export function detectCandidates(charges) {
  const groups = groupByMerchant(charges);
  const out = [];
  for (const [key, list] of groups) {
    const c = classifyMerchant(key, list);
    if (c.score > 0) out.push(c);
  }
  return out.sort((a, b) => monthlyEquivalent(b) - monthlyEquivalent(a));
}

/** Mandates that land within 2 days of each other: one can be moved. */
export function findDateClash(charges) {
  const byDay = charges
    .filter((c) => c.date && (c.upcoming || c.instrument === 'MANDATE'))
    .slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (let i = 1; i < byDay.length; i++) {
    const d = daysBetween(byDay[i - 1].date, byDay[i].date);
    if (d != null && d <= 2 && byDay[i].key !== byDay[i - 1].key) {
      return {
        earlier: byDay[i - 1],
        later: byDay[i],
        suggestedDay: 5,
        reason: `two debits land within ${d} day(s) of each other`,
      };
    }
  }
  return null;
}
