// pipeline.mjs — the product path: read, find, ask for a signal, decide, plan.
// Without SARVAM_API_KEY every signal step is skipped and the rules decide alone.
import { parseStatements } from './core/parse.js';
import { detectCandidates, findDateClash } from './core/detect.js';
import { decide } from './core/decide.js';
import { buildPlan } from './core/plan.js';
import { leakProbability } from './adapters/sarvam/prism.js';

export async function analyse(text, { signals = true, limit = 5, explainWith = null } = {}) {
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);

  const map = new Map();
  if (signals && process.env.SARVAM_API_KEY) {
    for (const candidate of candidates.slice(0, limit)) {
      try {
        const p = await leakProbability(candidate);
        if (p != null) map.set(candidate.key, { leak: p });
      } catch {
        // a signal that cannot be fetched is not a signal; carry on with the rules
      }
    }
  }

  const { flagged, dropped } = decide(candidates, map);

  const lines = new Map();
  if (explainWith && process.env.SARVAM_API_KEY) {
    for (const finding of flagged.slice(0, 3)) {
      try {
        lines.set(finding.key, await explainWith(finding));
      } catch {
        // the plain line is a nice-to-have; its absence changes nothing about the decision
      }
    }
  }

  const plan = buildPlan({ flagged, dropped, charges, dateClash: findDateClash(charges), explanations: lines });
  return { charges, candidates, flagged, dropped, plan, signalsUsed: map.size };
}
