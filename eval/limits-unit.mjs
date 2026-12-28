// eval/limits-unit.mjs — the speech routes cost money, so the budget has to hold.
// Checks the rule itself, then the same rule through the local server.
import { spawn } from 'node:child_process';
import { budgetCheck, limitsFrom, priceOf, memoryStore, LIMIT_DEFAULTS } from '../_worker.js';

let pass = 0;
let fail = 0;
function check(name, ok, extra = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
}

/* ---------- the rule ---------- */
const limits = { perMinute: 2, dailyCalls: 5, dailyRupees: 1 };
const store = memoryStore();
const call = (over = {}) => budgetCheck({ store, source: '1.2.3.4', kind: 'read', chars: 100, limits, ...over });

const first = await call();
const second = await call();
const third = await call();
check('budget: two calls fit a limit of two a minute', first.allowed && second.allowed, `${first.allowed},${second.allowed}`);
check('budget: the third is refused with 429', !third.allowed && third.status === 429, String(third.status));
check('budget: the refusal says what to do instead', /paste your messages/i.test(third.message || ''), third.message);
check('budget: the refusal carries a retry window', third.retryAfter > 0, String(third.retryAfter));

const otherSource = await budgetCheck({ store, source: '5.6.7.8', kind: 'read', chars: 100, limits });
check('budget: another source has its own minute', otherSource.allowed, String(otherSource.allowed));

// A daily rupee ceiling stops the third call even when the minute is free.
const rupeeStore = memoryStore();
const rupeeLimits = { perMinute: 10, dailyCalls: 100, dailyRupees: 1 };
const big = { store: rupeeStore, source: '9.9.9.9', kind: 'read', chars: 600, limits: rupeeLimits }; // 1.2 rupees a call
const r1 = await budgetCheck(big);
check('budget: a call that would pass the daily rupees is refused', !r1.allowed && r1.status === 429, `${r1.allowed}`);
check('budget: the money refusal mentions the budget', /budget for today/i.test(r1.message || ''), r1.message);

// A daily call ceiling, with the money left over.
const callStore = memoryStore();
const callLimits = { perMinute: 100, dailyCalls: 1, dailyRupees: 100 };
const c1 = await budgetCheck({ store: callStore, source: '8.8.8.8', kind: 'read', chars: 10, limits: callLimits });
const c2 = await budgetCheck({ store: callStore, source: '8.8.8.8', kind: 'read', chars: 10, limits: callLimits });
check('budget: the daily call ceiling holds', c1.allowed && !c2.allowed && c2.status === 429, `${c1.allowed},${c2.allowed}`);

check('budget: a minute of audio costs about half a rupee', Math.abs(priceOf('transcribe', { seconds: 60 }) - 0.51) < 0.001, String(priceOf('transcribe', { seconds: 60 })));
check('budget: 1,500 characters of speech costs about three rupees', Math.abs(priceOf('read', { chars: 1500 }) - 3) < 0.001, String(priceOf('read', { chars: 1500 })));
check('budget: defaults are sane', LIMIT_DEFAULTS.perMinute >= 1 && LIMIT_DEFAULTS.dailyRupees >= 1, JSON.stringify(LIMIT_DEFAULTS));
check('budget: env overrides are read', limitsFrom({ CHHUTTA_RATE_PER_MINUTE: '3', CHHUTTA_DAILY_RUPEES: '7' }).perMinute === 3 && limitsFrom({ CHHUTTA_DAILY_RUPEES: '7' }).dailyRupees === 7);
check('budget: nonsense env falls back to the default', limitsFrom({ CHHUTTA_RATE_PER_MINUTE: 'lots' }).perMinute === LIMIT_DEFAULTS.perMinute);

/* ---------- the same rule, through the local server ---------- */
const PORT = 8097;
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('node', ['web/serve.mjs'], {
  env: { ...process.env, PORT: String(PORT), SARVAM_API_KEY: '', CHHUTTA_RATE_PER_MINUTE: '3', CHHUTTA_DAILY_CALLS: '50', CHHUTTA_DAILY_RUPEES: '50' },
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 800));

const post = (body) => fetch(`${BASE}/api/read`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

try {
  const empty = await post(JSON.stringify({}));
  check('server: an empty message is a 400, not a spent call', empty.status === 400, String(empty.status));

  const statuses = [];
  let last = null;
  for (let i = 0; i < 5; i++) {
    const res = await post(JSON.stringify({ text: 'Cancel my Netflix subscription.' }));
    statuses.push(res.status);
    if (res.status === 429) last = await res.json().catch(() => ({}));
  }
  check('server: the first calls go through to the missing-key answer', statuses.slice(0, 3).every((s) => s === 503), statuses.join(','));
  check('server: the fourth call in the same minute is a 429', statuses[3] === 429, statuses.join(','));
  check('server: the 429 explains itself', /paste your messages/i.test((last && last.error) || ''), (last && last.error) || '');
  check('server: the 429 carries retry_after', Number((last && last.retry_after) || 0) > 0, JSON.stringify(last));
} catch (err) {
  fail++;
  console.log('FAIL run —', err && err.message);
} finally {
  server.kill('SIGTERM');
}

// A clip the worker refuses must not be metered: the size check comes first.
let cacheWrites = 0;
globalThis.caches = {
  default: {
    async match() { return null; },
    async put() { cacheWrites++; },
  },
};
const { default: worker } = await import('../_worker.js');
const oversize = new Uint8Array(6 * 1024 * 1024 + 1);
const tooLong = await worker.fetch(
  new Request('https://chhutta.example/api/transcribe', {
    method: 'POST',
    headers: { 'content-type': 'audio/webm' },
    body: oversize,
  }),
  { SARVAM_API_KEY: 'test-key', ASSETS: { fetch: async () => new Response('ok') } },
);
check('transcribe: an oversize clip is refused with 413', tooLong.status === 413, String(tooLong.status));
check('transcribe: the refusal comes before the meter', cacheWrites === 0, `${cacheWrites} budget writes`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
