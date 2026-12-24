// decide.js — the decision contract.
// The model only supplies a signal (probability). The contract decides, and it
// takes the LOWER of (rule score, model signal): a model can never invent a leak,
// it can only lower confidence. If the model is wrong or returns junk, we lose
// findings, we never gain false ones.

export const THRESHOLD = 0.5;


// Money the user deliberately committed to. Recurring, yes, but not a leak:
// the product is about money that leaves without asking, not bills you chose.
const COMMITTED = /\b(rent|landlord|emi|loan|insurance|policy|lic|sip|mutual fund|school|tuition|hostel|maintenance|credit card bill|min due|property tax|milk|newspaper|water can|maid|cook|dhobi|gas cylinder)\b/i;

export function isCommitted(candidate) {
  const hay = `${candidate.key} ${candidate.merchant} ${candidate.charges.map((c) => c.raw).join(' ')}`;
  return COMMITTED.test(hay);
}

export function modelSignalToProbability(signal) {
  if (signal == null) return null;
  if (typeof signal === 'number' && Number.isFinite(signal)) return clamp(signal);
  if (typeof signal === 'object') {
    const p = signal.p ?? signal.probability ?? signal.leak;
    if (typeof p === 'number' && Number.isFinite(p)) return clamp(p);
  }
  return null; // junk in, no signal out
}

function clamp(x) {
  return Math.max(0, Math.min(1, x));
}

/**
 * @param {Array} candidates from detect.detectCandidates
 * @param {Map<string, any>} signals merchant key -> model signal (or null)
 */
export function decide(candidates, signals = new Map()) {
  const flagged = [];
  const dropped = [];
  for (const c of candidates) {
    if (isCommitted(c)) {
      dropped.push({ ...c, ruleScore: c.score, modelSignal: null, confidence: c.score, flagged: false, committed: true, decidedBy: 'committed bill, not a leak' });
      continue;
    }
    const modelP = modelSignalToProbability(signals.get(c.key));
    const final = modelP == null ? c.score : Math.min(c.score, modelP);
    const row = {
      ...c,
      ruleScore: c.score,
      modelSignal: modelP,
      confidence: Number(final.toFixed(2)),
      flagged: final >= THRESHOLD,
      decidedBy: modelP == null ? 'rules only' : 'rules and signal, lower value wins',
    };
    (row.flagged ? flagged : dropped).push(row);
  }
  return { flagged, dropped };
}
