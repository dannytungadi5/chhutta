import { parseStatements } from '/core/parse.js';
import { detectCandidates, findDateClash } from '/core/detect.js';
import { decide } from '/core/decide.js';
import { buildPlan, rupees, pretty } from '/core/plan.js';
import { createRecorder } from '/web/recorder.js';

const $ = (id) => document.getElementById(id);
// Set by the build: true when the page ships with the two Sarvam routes behind it.
const API = typeof __CHHUTTA_API__ !== 'undefined' && __CHHUTTA_API__;
const REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function inr(n) {
  return '\u20b9' + Math.round(n).toLocaleString('en-IN');
}

// The number climbs from zero to the real total, then lands on the exact value.
// A timer guarantees the exact number even if animation frames stop arriving.
function countUp(el, target, duration = 620) {
  const final = inr(target);
  if (REDUCE) {
    el.textContent = final;
    return;
  }
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    el.textContent = final;
  };
  const start = performance.now();
  const step = (now) => {
    if (done) return;
    const t = Math.min(1, (now - start) / duration);
    el.textContent = inr(target * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(step);
    else finish();
  };
  requestAnimationFrame(step);
  setTimeout(finish, duration + 120);
}

const setRead = (text) => {
  const label = els.read.querySelector('.lbl');
  if (label) label.textContent = text;
  else els.read.textContent = text;
};

const page = document.querySelector('.page');

const els = {
  sms: $('sms'), go: $('go'), sample: $('sample'), read: $('read'), note: $('note'),
  result: $('result'), total: $('total'), sub: $('sub'), cancels: $('cancels'),
  moves: $('moves'), committed: $('committed'), committedList: $('committedList'),
};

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
  onState: (state, message) => {
    els.note.hidden = false;
    if (state === 'recording') els.note.textContent = 'Listening. Tap again to stop.';
    else if (state === 'reading') els.note.textContent = 'Writing down what you said.';
    else if (state === 'done') els.note.textContent = 'Added. Check the lines, then find the leaks.';
    else if (state === 'error') els.note.textContent = message;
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
  render(plan, charges.length);
});

let replayLines = new Map();

function explanationsFor(flagged) {
  return replayLines;
}

function render(plan, chargeCount) {
  els.result.hidden = false;
  // One column until there is something to show; two columns from here on.
  page.classList.add('has-result');
  countUp(els.total, plan.monthlyTotal);
  els.sub.textContent = plan.cancels.length
    ? `${plan.cancels.length} leaks found in ${chargeCount} debits.`
    : `${plan.headline}. ${chargeCount} debits read.`;

  els.cancels.innerHTML = '';
  plan.cancels.forEach((c, i) => {
    const el = card(c);
    if (!REDUCE) {
      el.style.animationDelay = 120 + i * 90 + 'ms';
      // Safety net: if animation frames never arrive, the card still shows.
      setTimeout(() => {
        el.style.animation = 'none';
        el.style.opacity = '1';
        el.style.transform = 'none';
      }, 700 + i * 90);
    }
    els.cancels.appendChild(el);
  });

  els.moves.innerHTML = '';
  for (const m of plan.moves) els.moves.appendChild(moveCard(m));

  const hasCommitted = plan.committed.length > 0;
  els.committed.hidden = !hasCommitted;
  els.committedList.innerHTML = '';
  for (const c of plan.committed) {
    const li = document.createElement('li');
    li.textContent = `${c.merchant} — ${rupees(c.rupeesPerMonth)} a month`;
    els.committedList.appendChild(li);
  }

  if (plan.reminder) addIcsButton(plan.reminder);
}

function card(c) {
  const el = document.createElement('article');
  el.className = 'card';
  el.innerHTML = `
    <div class="who"><span class="name"></span><span class="amount"></span></div>
    <p class="why"></p>
    <pre></pre>
    <div class="acts">
      <button class="ghost copy" type="button"><svg class="ic"><use href="#i-copy"/></svg><span>Copy the message</span></button>
      <button class="ghost play" type="button" title="Hear it read out by Sarvam"><svg class="ic"><use href="#i-play"/></svg><span>Listen</span></button>
    </div>`;
  el.querySelector('.name').textContent = c.merchant;
  el.querySelector('.amount').textContent = `${rupees(c.rupeesPerMonth)}/mo`;
  const base = c.when ? `${c.why}. ${c.when}` : c.why;
  el.querySelector('.why').textContent = c.line ? `${base} ${c.line}` : base;
  el.querySelector('pre').textContent = c.preparedText;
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

function moveCard(m) {
  const el = document.createElement('article');
  el.className = 'card move';
  el.innerHTML = '<div class="who"><span class="name"></span><span class="amount">move it</span></div><p class="why"></p>';
  el.querySelector('.name').textContent = m.merchant;
  el.querySelector('.why').textContent = `${m.why}. Ask for the debit date to move from ${pretty(m.from)} to the ${m.toDay}th.`;
  return el;
}

function addIcsButton(ics) {
  if (document.getElementById('ics')) return;
  const b = document.createElement('button');
  b.id = 'ics';
  b.className = 'ghost';
  b.type = 'button';
  b.innerHTML = '<svg class="ic"><use href="#i-calendar"/></svg><span>Add the reminders to my calendar</span>';
  b.style.marginTop = '14px';
  b.addEventListener('click', () => {
    const blob = new Blob([ics], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'chhutta-reminders.ics';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  els.cancels.after(b);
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
