// mock/index.js — default adapters. No network, no key, no credits.
export const mockSignals = new Map(); // empty: the rules decide on their own

export async function mockExplain(finding) {
  return finding.merchant + ' charged ' + finding.count + ' times. ' + (finding.reasons[0] || '');
}
