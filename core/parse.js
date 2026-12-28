// parse.js — SMS/statement text -> charges. No network, no model. Deterministic.

const AMOUNT_RE = /(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i;
const DATE_PATTERNS = [
  /\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/,
  /\b(\d{1,2})[\s-](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,-]*(\d{2,4})?\b/i,
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s*(\d{2,4})?\b/i,
];
const MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };
const MERCHANT_STOP = /^(via|using|ref|refno|reference|upi|neft|imps|ach|nach|txn|trf|transfer|avl|bal|info|towards|to|at|for|as|per|your|mandate|autopay|subscription)\b/i;

const INSTRUMENTS = [
  ['MANDATE', /\b(autopay|mandate|nach|ecs|standing instruction|\bsi\b|e-mandate|recurring)\b/i],
  ['UPI', /\b(upi|vpa|@ok|@ybl|@paytm|@axl)\b/i],
  ['CARD', /\b(card|debit card|credit card)\b/i],
  ['NETBANKING', /\b(net ?banking|neft|imps)\b/i],
];

export function parseAmount(line) {
  const m = AMOUNT_RE.exec(line);
  if (!m) return null;
  return Number(m[1].replace(/,/g, ''));
}

export function parseDate(line, fallbackYear = 2026) {
  for (const re of DATE_PATTERNS) {
    const m = re.exec(line);
    if (!m) continue;
    const low = line.toLowerCase();
    if (MONTHS[low.slice(m.index, m.index + 3).toLowerCase()] || MONTHS[(m[2] || '').toLowerCase()]) {
      // month-name forms
      if (MONTHS[(m[1] || '').toLowerCase()]) {
        const mon = MONTHS[m[1].toLowerCase()];
        const day = Number(m[2]);
        let year = m[3] ? Number(m[3]) : fallbackYear;
        if (year < 100) year += 2000;
        return iso(year, mon, day);
      }
      if (MONTHS[(m[2] || '').toLowerCase()]) {
        const day = Number(m[1]);
        const mon = MONTHS[m[2].toLowerCase()];
        let year = m[3] ? Number(m[3]) : fallbackYear;
        if (year < 100) year += 2000;
        return iso(year, mon, day);
      }
    }
    const a = Number(m[1]), b = Number(m[2]);
    let year = m[3] ? Number(m[3]) : fallbackYear;
    if (year < 100) year += 2000;
    // dd/mm or mm/dd: assume dd/mm when first > 12
    if (a > 12) return iso(year, b, a);
    return iso(year, b, a);
  }
  return null;
}

function iso(y, m, d) {
  if (!m || !d || m > 12 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseMerchant(line) {
  const cleaned = line.replace(/[.,;]+$/g, ' ');
  // "to / at / towards / for" as before, plus the card-alert wording:
  // "Rs.649 spent on NETFLIX", "spent at ...", "paid to ...".
  const m = /\b(?:to|at|towards|for|info|spent on|spent at|paid to|paid at|purchase at|charged at|debited for)\s+([A-Za-z0-9@._\-&' ]{3,60})/i.exec(cleaned);
  if (!m) return null;
  let raw = m[1].trim();
  // "NETFLIX on 09-12-26. Ref 1" ends where the date or the reference begins.
  raw = raw.replace(/\s+(?:on\s+)?\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}[\s\S]*$/i, '').replace(/\s+(?:ref|refno|reference|avl|bal)\b[\s\S]*$/i, '').trim();
  // A card alert names the card first: "your HDFC Card at NETFLIX". Only then
  // is the merchant what comes after the last "at" or "to"; elsewhere that
  // would grab the tail of a sentence ("... To cancel, use the app").
  if (/^(?:your|the|a|an)\s/i.test(raw)) {
    const lastHop = raw.split(/\s+(?:at|to)\s+/i).pop();
    if (lastHop && lastHop.trim().length >= 3) raw = lastHop.trim();
  }
  raw = raw.replace(/^(?:your|the|a|an)\s+/i, '');
  const words = raw.split(/\s+/);
  const kept = [];
  for (const w of words) {
    if (MERCHANT_STOP.test(w)) break;
    kept.push(w);
    if (kept.length >= 4) break;
  }
  raw = kept.join(' ').replace(/\s+/g, ' ').replace(/[^A-Za-z0-9]+$/, '').trim();
  return raw.length >= 2 ? raw : null;
}

export function instrumentOf(line) {
  for (const [name, re] of INSTRUMENTS) if (re.test(line)) return name;
  return 'OTHER';
}

const UPCOMING = /\b(will be debited|is scheduled|scheduled to be debited|due on|upcoming|will get debited|to be debited)\b/i;

export function isUpcoming(line) {
  return UPCOMING.test(line);
}

export function isDebit(line) {
  return /\b(debited|spent|paid|withdrawn|charged|purchase|sent)\b/i.test(line) &&
    !/\b(credited|refund|reversed|reversal|received)\b/i.test(line);
}

export function normalizeMerchant(name) {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/\b(pvt|ltd|limited|india|payments?|technologies|services|inc|com)\b/g, ' ')
    .replace(/\b(autopay|auto pay|mandate|nach|ecs|subscription|recurring|standing instruction|si)\b/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse a blob of SMS lines into charge objects. */
export function parseStatements(text, opts = {}) {
  const lines = String(text || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const charges = [];
  // The same message pasted twice is still one charge. Two different messages
  // about the same debit (a card alert and a bank SMS) collapse the same way.
  const seen = new Set();
  for (const line of lines) {
    if (!isDebit(line)) continue;
    const amount = parseAmount(line);
    const date = parseDate(line, opts.year || 2026);
    const merchant = parseMerchant(line);
    if (amount == null || !merchant) continue;
    const signature = `${date || ''}|${amount}|${normalizeMerchant(merchant)}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    charges.push({
      date: date || null,
      amount,
      merchant,
      key: normalizeMerchant(merchant),
      instrument: instrumentOf(line),
      upcoming: isUpcoming(line),
      raw: line,
    });
  }
  return charges.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
