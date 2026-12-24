import { parseStatements } from '/core/parse.js';
import { detectCandidates, findDateClash } from '/core/detect.js';
import { decide } from '/core/decide.js';
import { buildPlan, rupees } from '/core/plan.js';
import { createRecorder } from '/web/recorder.js';

const $ = (id) => document.getElementById(id);
const els = {
  sms: $('sms'), go: $('go'), sample: $('sample'), read: $('read'), note: $('note'),
  result: $('result'), total: $('total'), sub: $('sub'), cancels: $('cancels'),
  moves: $('moves'), committed: $('committed'), committedList: $('committedList'),
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pretty(iso) {
  if (!iso) return '';
  const [y, mo, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}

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
    els.read.textContent = 'Read them aloud';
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
    els.read.textContent = 'Read them aloud';
    return;
  }
  try {
    await recorder.start();
    els.read.textContent = 'Stop recording';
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
  els.total.textContent = rupees(plan.monthlyTotal);
  els.sub.textContent = plan.cancels.length
    ? `${plan.cancels.length} leaks found in ${chargeCount} debits.`
    : `${plan.headline}. ${chargeCount} debits read.`;

  els.cancels.innerHTML = '';
  for (const c of plan.cancels) els.cancels.appendChild(card(c));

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
    <button class="ghost copy" type="button">Copy the message</button>`;
  el.querySelector('.name').textContent = c.merchant;
  el.querySelector('.amount').textContent = `${rupees(c.rupeesPerMonth)}/mo`;
  const base = c.nextDate ? `${c.why}. Next charge ${pretty(c.nextDate)}.` : c.why;
  el.querySelector('.why').textContent = c.line ? `${base} ${c.line}` : base;
  el.querySelector('pre').textContent = c.preparedText;
  el.querySelector('.copy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(c.preparedText);
    e.target.textContent = 'Copied';
    setTimeout(() => (e.target.textContent = 'Copy the message'), 1600);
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

function addIcsButton(ics) {
  if (document.getElementById('ics')) return;
  const b = document.createElement('button');
  b.id = 'ics';
  b.className = 'ghost';
  b.type = 'button';
  b.textContent = 'Add the reminders to my calendar';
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
