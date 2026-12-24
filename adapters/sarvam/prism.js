// prism.js — a calibrated probability for one question: did this person choose this charge?
// POST https://api.sarvam.ai/v2/systemone, model sarvam-prism. Input is billed, output is free.
// The answer is a signal. It never becomes a finding on its own; core/decide.js decides.
import { call } from './client.js';

export async function leakProbability(finding) {
  const state = [
    `Merchant: ${finding.merchant}`,
    `Charged ${finding.count} times.`,
    `Pattern: ${finding.reasons.join('; ') || 'single charge'}.`,
    `Instrument: ${[...new Set(finding.charges.map((c) => c.instrument))].join(', ')}.`,
  ].join(' ');

  const body = JSON.stringify({
    model: 'sarvam-prism',
    state,
    questions: {
      chosen: {
        type: 'noul',
        instructions: 'Did the person knowingly choose to keep paying this charge?',
      },
    },
  });

  const json = await call('/v2/systemone', {
    body,
    headers: { 'content-type': 'application/json' },
    estimateKind: 'sarvam-prism',
    estimateAmount: 400,
  });

  const answer = json?.answers?.chosen;
  const probability = typeof answer?.noul === 'number' ? answer.noul : null;
  if (probability == null) return null;
  // Prism answers "did they choose it". A leak is the other side of that answer.
  return 1 - probability;
}
