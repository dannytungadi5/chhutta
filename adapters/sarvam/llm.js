// llm.js — one short line that explains a finding in the person's own words.
// POST https://api.sarvam.ai/v1/chat/completions, model sarvam-105b.
// The model never decides what is a leak. It explains a decision the rules already made.
import { call } from './client.js';

const PROMPT = 'You write one line for a money report. Plain Hinglish, no jargon, no advice, at most 14 words. State what happened, not what to feel.';

export async function explain(finding) {
  const body = JSON.stringify({
    model: 'sarvam-105b',
    temperature: 0.2,
    max_tokens: 60,
    messages: [
      { role: 'system', content: PROMPT },
      { role: 'user', content: 'Merchant: ' + finding.merchant + '. Charged ' + finding.count + ' times. Reason: ' + finding.reasons.join('; ') + '.' },
    ],
  });
  const json = await call('/v1/chat/completions', {
    body,
    headers: { 'content-type': 'application/json' },
    estimateKind: 'sarvam-105b',
    estimateAmount: 1200,
  });
  return (json.choices?.[0]?.message?.content || '').trim();
}
