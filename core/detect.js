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

    if (monthly >= 1 && spread <= 1.15) {
      score += 0.55;
      cadence = 'monthly';
      reasons.push(`charged ${list.length} times, about ${Math.round(med)} each, monthly`);
    } else if (weekly >= 1 && spread <= 1.15) {
      score += 0.5;
      cadence = 'weekly';
      reasons.push(`charged weekly, ${list.length} times, about ${Math.round(med)} each`);
    } else if (yearly >= 1) {
      score += 0.45;
      cadence = 'yearly';
      reasons.push(`charged once a year, about ${Math.round(med)}`);
    }

    // trial -> paid: small first charge, much bigger later
    if (list.length >= 2 && amounts[0] <= 5 && med >= 99) {
      score += 0.55;
      reasons.push(`started at ${amounts[0]} then jumped to ${Math.round(med)}`);
    }
    // fee creep
    if (list.length >= 3 && amounts[amounts.length - 1] > amounts[0] * 1.05 && cadence) {
      score += 0.2;
      reasons.push(`price rose from ${amounts[0]} to ${amounts[amounts.length - 1]}`);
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
    cadence,
    score: Math.min(1, Number(score.toFixed(2))),
    reasons,
    charges: list,
  };
}

/** Monthly-equivalent rupees for a candidate. */
export function monthlyEquivalent(cand) {
  if (cand.cadence === 'weekly') return cand.median * 4.33;
  if (cand.cadence === 'yearly') return cand.median / 12;
  return cand.median;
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
