// client.js — the only place that talks to the network.
import { assertBudget, estimate, record } from './guard.js';

export const BASE = process.env.SARVAM_BASE || 'https://api.sarvam.ai';

export function apiKey() {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new Error('SARVAM_API_KEY is not set. The app runs on fixtures without it.');
  return key;
}

export async function call(path, { method = 'POST', body, headers = {}, estimateKind, estimateAmount } = {}) {
  const guess = estimateKind ? estimate(estimateKind, estimateAmount) : 0;
  assertBudget(guess);
  const res = await fetch(BASE + path, {
    method,
    headers: { 'api-subscription-key': apiKey(), ...headers },
    body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    record({ path, status: res.status, rupees: 0, error: json?.error?.message || res.statusText });
    throw new Error('Sarvam ' + path + ' failed: ' + res.status + ' ' + (json?.error?.message || ''));
  }
  const billed = Number(json?.usage?.rupees ?? json?.usage?.cost ?? guess);
  record({ path, status: res.status, rupees: billed, usage: json?.usage ?? null });
  return json;
}
