// guard.js — a hard ceiling on what this build can spend.
// Every call is priced before it is made; the ledger records what was actually used.
import fs from 'node:fs';
import path from 'node:path';

export const CAP_RUPEES = Number(process.env.CHHUTTA_CAP || 25);

// Pay-as-you-go rates in rupees, from the published price list (24 Dec 2026).
export const RATES = {
  'saaras:v4': { per: 'minute', rupees: 0.49 },
  'sarvam-105b': { per: 'million-tokens', input: 10, output: 25 },
  'bulbul:v4-flash': { per: 'thousand-chars', rupees: 2.0 },
  'bulbul:v3': { per: 'thousand-chars', rupees: 3.0 },
  'bulbul:v4-pro': { per: 'thousand-chars', rupees: 1.0 },
  'sarvam-prism': { per: 'million-tokens', input: 4, output: 0 },
};

const LEDGER = process.env.CHHUTTA_LEDGER || path.join(process.cwd(), 'demo/ledger.jsonl');

export function spentSoFar() {
  try {
    return fs.readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean)
      .reduce((sum, line) => sum + (JSON.parse(line).rupees || 0), 0);
  } catch {
    return 0;
  }
}

export function estimate(kind, amount) {
  const rate = RATES[kind];
  if (!rate) throw new Error('unknown rate for ' + kind);
  if (rate.per === 'minute') return rate.rupees * amount;
  if (rate.per === 'thousand-chars') return (rate.rupees * amount) / 1000;
  if (rate.per === 'million-tokens') return (rate.input * amount) / 1_000_000;
  return 0;
}

export function assertBudget(nextRupees) {
  const spent = spentSoFar();
  if (spent + nextRupees > CAP_RUPEES) {
    throw new Error('budget guard: ' + spent.toFixed(2) + ' spent, ' + nextRupees.toFixed(2) + ' more would pass the ' + CAP_RUPEES + ' cap');
  }
}

export function record(entry) {
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  fs.appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
}
