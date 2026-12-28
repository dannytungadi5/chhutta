import { parseStatements } from '/core/parse.js';
import { detectCandidates, findDateClash } from '/core/detect.js';
import { decide } from '/core/decide.js';
import { buildPlan, remindersIcs, rupees, pretty } from '/core/plan.js';
import { createRecorder } from '/web/recorder.js';

const $ = (id) => document.getElementById(id);
// Set by the build: true when the page ships with the two Sarvam routes behind it.
const API = typeof __CHHUTTA_API__ !== 'undefined' && __CHHUTTA_API__;
const REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function inr(n) {
  return '\u20b9' + Math.round(n).toLocaleString('en-IN');
}

const setRead = (text) => {
  const label = els.read.querySelector('.lbl');
  if (label) label.textContent = text;
  else els.read.textContent = text;
};

const page = document.querySelector('.page');

const els = {
  sms: $('sms'), go: $('go'), sample: $('sample'), read: $('read'), note: $('note'),
  result: $('result'), total: $('total'), sub: $('sub'), kept: $('kept'),
  cancels: $('cancels'), moves: $('moves'),
  committedList: $('committedList'), timeline: $('timeline'),
  leaksEmpty: $('leaksEmpty'), daysEmpty: $('daysEmpty'), chosenEmpty: $('chosenEmpty'),
  icsLeaks: $('icsLeaks'), icsDays: $('icsDays'),
  countLeaks: $('countLeaks'), countDays: $('countDays'), countChosen: $('countChosen'),
};

const tabs = Array.from(document.querySelectorAll('.tab'));

// One place holds what the reader is looking at. Every number on the page is
// summed from these lists, so the headline can never disagree with the cards.
const state = {
  leaks: [],
  chosen: [],
  upcoming: [],
  moves: [],
  chargeCount: 0,
  ticked: new Set(),
  kept: new Set(),
  reminded: new Set(),
  tab: 'leaks',
  shown: 0,
};

/* ---------- the number ---------- */

// The number climbs to the real total, then lands on the exact value. A timer
// guarantees the exact number even if animation frames stop arriving.
function setTotal(target, animate) {
  const from = state.shown;
  state.shown = target;
  const final = inr(target);
  if (!animate || REDUCE || from === target) {
    els.total.textContent = final;
    return;
  }
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    els.total.textContent = final;
  };
  const start = performance.now();
  const duration = 500;
  const step = (now) => {
    if (done) return;
    const t = Math.min(1, (now - start) / duration);
    const value = from + (target - from) * (1 - Math.pow(1 - t, 3));
    els.total.textContent = inr(value);
    if (t < 1) requestAnimationFrame(step);
    else finish();
  };
  requestAnimationFrame(step);
  setTimeout(finish, duration + 120);
}

function updateHead(animate) {
  const open = state.leaks.filter((c) => !state.ticked.has(c.key));
  const done = state.leaks.filter((c) => state.ticked.has(c.key));
  const total = open.reduce((sum, c) => sum + c.rupeesPerMonth, 0);
  const kept = done.reduce((sum, c) => sum + c.rupeesPerMonth, 0);
  setTotal(total, animate);
  els.sub.textContent = state.leaks.length
    ? `${state.leaks.length} ${state.leaks.length === 1 ? 'leak' : 'leaks'} found in ${state.chargeCount} debits.`
    : `No leaks found in ${state.chargeCount} debits.`;
  els.kept.hidden = kept === 0;
  els.kept.textContent = `${rupees(kept)} a month you keep`;
}

function updateCounts() {
  els.countLeaks.textContent = String(state.leaks.length);
  els.countDays.textContent = String(state.upcoming.length);
  els.countChosen.textContent = String(state.chosen.length);
}

/* ---------- the three tabs ---------- */

function showTab(name) {
  state.tab = name;
  for (const tab of tabs) {
    const on = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    tab.tabIndex = on ? 0 : -1;
    const panel = $(tab.getAttribute('aria-controls'));
    if (panel) panel.hidden = !on;
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => showTab(tab.dataset.tab));
  tab.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = tabs.indexOf(tab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    showTab(next.dataset.tab);
  });
}

/* ---------- leaks ---------- */

function renderLeaks() {
  els.cancels.innerHTML = '';
  state.leaks.forEach((c, i) => {
    const el = card(c);
    if (!REDUCE) {
      el.style.animationDelay = 120 + i * 90 + 'ms';
      // Safety net: if animation frames never arrive, the card still shows.
      setTimeout(() => {
        el.style.animation = 'none';
        el.style.opacity = el.classList.contains('done') ? '0.62' : '1';
        el.style.transform = 'none';
      }, 700 + i * 90);
    }
    els.cancels.appendChild(el);
  });

  els.moves.innerHTML = '';
  for (const m of state.moves) els.moves.appendChild(moveCard(m));

  els.leaksEmpty.hidden = state.leaks.length > 0;
  els.icsLeaks.hidden = !state.leaks.some((c) => !state.ticked.has(c.key) && c.nextDate);
  updateCounts();
}

function card(c) {
  const ticked = state.ticked.has(c.key);
  const el = document.createElement('article');
  el.className = ticked ? 'card done' : 'card';
  el.dataset.key = c.key;
  el.innerHTML = `
    <div class="who">
      <label class="tick">
        <input type="checkbox" class="tickbox"${ticked ? ' checked' : ''} />
        <span class="tick-ui"><svg class="ic"><use href="#i-check"/></svg></span>
        <span class="tick-text">Mark as done</span>
      </label>
      <span class="name"></span>
      <span class="amount"></span>
    </div>
    <p class="why"></p>
    <pre></pre>
    <div class="acts">
      <button class="ghost copy" type="button"><svg class="ic"><use href="#i-copy"/></svg><span>Copy the message</span></button>
      <button class="ghost play" type="button" title="Hear it read out by Sarvam"><svg class="ic"><use href="#i-play"/></svg><span>Listen</span></button>
    </div>
    <details class="how-cancel">
      <summary>Cancel it in your UPI app</summary>
      <ol>
        <li>Open the app the mandate was set up in: Google Pay, PhonePe, Paytm, or your bank's own app.</li>
        <li>Go to Profile or Settings, then AutoPay, Mandates or Subscriptions.</li>
        <li>Pick this merchant, tap Cancel or Revoke, and confirm with your UPI PIN.</li>
      </ol>
      <p>Your bank has to tell you at least 24 hours before every debit on a mandate, and that message is your chance to skip one payment without closing the whole thing.</p>
    </details>`;

  el.querySelector('.name').textContent = c.merchant;
  el.querySelector('.amount').textContent = `${rupees(c.rupeesPerMonth)}/mo`;
  const base = c.when ? `${c.why}. ${c.when}` : c.why;
  el.querySelector('.why').textContent = c.line ? `${base} ${c.line}` : base;
  el.querySelector('pre').textContent = c.preparedText;

  el.querySelector('.tickbox').addEventListener('change', (e) => {
    if (e.target.checked) state.ticked.add(c.key);
    else state.ticked.delete(c.key);
    el.classList.toggle('done', e.target.checked);
    el.style.opacity = e.target.checked ? '0.62' : '1';
    els.icsLeaks.hidden = !state.leaks.some((x) => !state.ticked.has(x.key) && x.nextDate);
    updateHead(true);
  });

  const playBtn = el.querySelector('.play');
  if (API) playBtn.addEventListener('click', () => playAloud(c.preparedText, playBtn));
  else playBtn.remove();

  el.querySelector('.copy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(c.preparedText);
    const label = e.currentTarget.querySelector('span');
    label.textContent = 'Copied';
    setTimeout(() => (label.textContent = 'Copy the message'), 1600);
  });

  return el;
}

function moveCard(m) {
  const el = document.createElement('article');
  el.className = 'card move';
  el.innerHTML = '<div class="who"><span class="name"></span><span class="amount">move it</span></div><p class="why"></p>';
  el.querySelector('.name').textContent = m.merchant;
  el.querySelector('.why').textContent = `${m.why}. Ask for the debit date to move from ${pretty(m.from)} to the ${m.toDay}th.`;
  return el;
}

/* ---------- bills you chose ---------- */

function renderChosen() {
  els.committedList.innerHTML = '';
  for (const c of state.chosen) {
    const kept = state.kept.has(c.key);
    const li = document.createElement('li');
    li.className = kept ? 'chosen-row kept' : 'chosen-row';
    li.dataset.key = c.key;
    li.innerHTML = `
      <div class="who"><span class="name"></span><span class="amount"></span></div>
      <p class="why"></p>
      <div class="acts">
        <button class="ghost keep" type="button"></button>
        <button class="ghost promote" type="button">This one is a leak</button>
      </div>`;
    li.querySelector('.name').textContent = c.merchant;
    li.querySelector('.amount').textContent = `${rupees(c.rupeesPerMonth)}/mo`;
    li.querySelector('.why').textContent = [c.why, c.nextLabel].filter(Boolean).join('. ');
    li.querySelector('.keep').textContent = kept ? 'Kept' : 'Keep it';
    li.querySelector('.keep').addEventListener('click', () => {
      if (state.kept.has(c.key)) state.kept.delete(c.key);
      else state.kept.add(c.key);
      renderChosen();
    });
    li.querySelector('.promote').addEventListener('click', () => promote(c.key));
    els.committedList.appendChild(li);
  }
  els.chosenEmpty.hidden = state.chosen.length > 0;
  updateCounts();
}

// Moving a bill the reader chose into the leaks is the reader's call, not the
// product's. The message and the amount come from the same plan as every other
// card, so nothing is recalculated or invented here.
function promote(key) {
  const i = state.chosen.findIndex((c) => c.key === key);
  if (i < 0) return;
  const [item] = state.chosen.splice(i, 1);
  state.kept.delete(key);
  state.leaks.push({ ...item, kind: 'cancel' });
  const dated = state.upcoming.find((u) => u.key === key);
  if (dated) dated.kind = 'cancel';
  renderLeaks();
  renderChosen();
  renderTimeline();
  updateHead(true);
  showTab('leaks');
}

/* ---------- next 30 days ---------- */

function renderTimeline() {
  els.timeline.innerHTML = '';
  for (const u of state.upcoming) {
    const li = document.createElement('li');
    li.className = 'day-row';
    li.dataset.key = u.key;
    li.innerHTML = `
      <span class="day"></span>
      <span class="name"></span>
      <span class="amount"></span>
      <span class="tag"></span>
      <label class="remind"><input type="checkbox"${state.reminded.has(u.key) ? ' checked' : ''} /><span>Remind me</span></label>`;
    li.querySelector('.day').textContent = pretty(u.date);
    li.querySelector('.name').textContent = u.merchant;
    li.querySelector('.amount').textContent = `${rupees(u.rupeesPerMonth)}/mo`;
    const tag = li.querySelector('.tag');
    tag.textContent = u.kind === 'cancel' ? 'leak' : 'chosen';
    tag.classList.add(u.kind === 'cancel' ? 'tag-leak' : 'tag-chosen');
    li.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) state.reminded.add(u.key);
      else state.reminded.delete(u.key);
      els.icsDays.hidden = !state.upcoming.some((x) => state.reminded.has(x.key));
    });
    els.timeline.appendChild(li);
  }
  els.daysEmpty.hidden = state.upcoming.length > 0;
  els.icsDays.hidden = !state.upcoming.some((x) => state.reminded.has(x.key));
  updateCounts();
}

/* ---------- calendar files ---------- */

function downloadIcs(ics) {
  if (!ics) return;
  const blob = new Blob([ics], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'chhutta-reminders.ics';
  a.click();
  URL.revokeObjectURL(a.href);
}

els.icsLeaks.addEventListener('click', () => {
  const items = state.leaks
    .filter((c) => !state.ticked.has(c.key) && c.nextDate)
    .map((c) => ({ merchant: c.merchant, date: c.nextDate, isEstimate: c.nextIsEstimate }));
  downloadIcs(remindersIcs(items));
});

els.icsDays.addEventListener('click', () => {
  const items = state.upcoming
    .filter((u) => state.reminded.has(u.key))
    .map((u) => ({ merchant: u.merchant, date: u.date, isEstimate: u.isEstimate }));
  downloadIcs(remindersIcs(items));
});

/* ---------- input ---------- */

async function loadSample() {
  const res = await fetch('/fixtures/statements.json');
  const fixtures = await res.json();
  const pick = fixtures.find((f) => f.id === 'demo-household') || fixtures[0];
  els.sms.value = pick.sms.join('\n');
  els.note.hidden = true;
}

els.sample.addEventListener('click', () => {
  loadSample().catch(() => {
    els.note.hidden = false;
    els.note.textContent = 'Could not load the sample. Paste your messages instead.';
  });
});

const recorder = createRecorder({
  onText: (text) => {
    els.sms.value = (els.sms.value ? els.sms.value + '\n' : '') + text;
    setRead('Read aloud');
  },
  onState: (state_, message) => {
    els.note.hidden = false;
    if (state_ === 'recording') els.note.textContent = 'Listening. Tap again to stop.';
    else if (state_ === 'reading') els.note.textContent = 'Writing down what you said.';
    else if (state_ === 'done') els.note.textContent = 'Added. Check the lines, then find the leaks.';
    else if (state_ === 'error') els.note.textContent = message;
  },
});

els.read.addEventListener('click', async () => {
  if (recorder.isRecording()) {
    recorder.stop();
    setRead('Read aloud');
    return;
  }
  try {
    await recorder.start();
    setRead('Stop');
  } catch (err) {
    els.note.hidden = false;
    els.note.textContent = 'No microphone, or speech input is off in this build. Paste your messages instead.';
  }
});

els.go.addEventListener('click', () => {
  const text = els.sms.value.trim();
  if (!text) {
    els.note.hidden = false;
    els.note.textContent = 'Paste at least one message.';
    return;
  }
  els.note.hidden = true;
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);
  const { flagged, dropped } = decide(candidates, new Map()); // no model signal: the rules decide
  const plan = buildPlan({ flagged, dropped, charges, dateClash: findDateClash(charges), explanations: explanationsFor(flagged) });

  state.leaks = plan.cancels;
  state.chosen = plan.committed;
  state.upcoming = plan.upcoming;
  state.moves = plan.moves;
  state.chargeCount = charges.length;
  state.ticked = new Set();
  state.kept = new Set();
  state.reminded = new Set(plan.upcoming.map((u) => u.key));
  state.shown = 0;

  render(plan);
});

let replayLines = new Map();

function explanationsFor() {
  return replayLines;
}

function render(plan) {
  els.result.hidden = false;
  // One column until there is something to show; two columns from here on.
  page.classList.add('has-result');
  renderLeaks();
  renderChosen();
  renderTimeline();
  showTab('leaks');
  updateHead(true);
}

/* ---------- speech out ---------- */

// One spoken copy per message per visit: pressing Listen twice costs nothing.
const spoken = new Map();

async function playAloud(text, btn) {
  const label = btn.querySelector('span');
  if (spoken.has(text)) {
    new Audio(spoken.get(text)).play();
    return;
  }
  btn.disabled = true;
  label.textContent = 'Reading\u2026';
  try {
    const res = await fetch('/api/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not read that out just now.');
    const src = 'data:audio/wav;base64,' + data.audio;
    spoken.set(text, src);
    await new Audio(src).play();
    label.textContent = 'Listen';
  } catch (err) {
    els.note.hidden = false;
    els.note.textContent = String(err.message || err);
    label.textContent = 'Listen';
  } finally {
    btn.disabled = false;
  }
}

// Replay mode: ?replay=<fixture id> uses one recorded run instead of the network.
async function loadReplay(id) {
  try {
    const res = await fetch(`/demo/cache/${id}.json`);
    if (!res.ok) return;
    const cache = await res.json();
    replayLines = new Map(Object.entries(cache.explanations || {}));
    els.sms.value = (cache.sms || []).join('\n');
  } catch {
    // no cache: the page still works on its own
  }
}

// Demo mode: ?demo=1 fills a sample and runs the analysis, so a screenshot or a
// recording shows the result without anyone typing.
const params = new URLSearchParams(location.search);
if (params.get('demo') === '1') {
  loadSample().then(() => els.go.click());
}
if (params.get('replay')) {
  loadReplay(params.get('replay'))
    .then(() => (els.sms.value ? null : loadSample()))
    .then(() => els.go.click());
}

// Sections below the fold fade in once, on the way down. Nothing is hidden if
// the browser cannot do it, and nothing moves if the person asked for less.
if ('IntersectionObserver' in window && !REDUCE) {
  document.documentElement.classList.add('js');
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
  setTimeout(() => document.querySelectorAll('.reveal:not(.in)').forEach((el) => el.classList.add('in')), 2500);
}
