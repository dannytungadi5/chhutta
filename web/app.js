import { parseStatements } from '/core/parse.js';
import { detectCandidates, findDateClash } from '/core/detect.js';
import { decide } from '/core/decide.js';
import { buildPlan, remindersIcs, rupees, pretty, localToday } from '/core/plan.js';
import { createRecorder } from '/web/recorder.js';
import { LANGS, t, isLang, speechLangOf } from '/core/i18n.js';

const $ = (id) => document.getElementById(id);
// Set by the build: true when the page ships with the two Sarvam routes behind it.
const API = typeof __CHHUTTA_API__ !== 'undefined' && __CHHUTTA_API__;
const REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function inr(n) {
  return '\u20b9' + Math.round(n).toLocaleString('en-IN');
}

// The reader's language. Fixed templates, no model, and numbers are values.
const LANG_KEY = 'chhutta.lang';
function currentLang() {
  const saved = (() => {
    try {
      return localStorage.getItem(LANG_KEY);
    } catch {
      return null;
    }
  })();
  return isLang(saved) ? saved : 'en';
}
const T = (key, values) => t(state.lang, key, values);

const setRead = (text) => {
  const label = els.read.querySelector('.lbl');
  if (label) label.textContent = text;
  else els.read.textContent = text;
};

const page = document.querySelector('.page');

const els = {
  sms: $('sms'), go: $('go'), sample: $('sample'), read: $('read'), note: $('note'),
  result: $('result'), total: $('total'), sub: $('sub'), kept: $('kept'),
  headline: document.querySelector('.headline'),
  cancels: $('cancels'), moves: $('moves'),
  committedList: $('committedList'), timeline: $('timeline'),
  undoBar: $('undoBar'), undoText: $('undoText'), undoBtn: $('undoBtn'),
  year: $('year'), yearCheck: $('yearCheck'), split: $('split'), share: $('share'), lang: $('lang'),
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
  remindBackup: new Map(),
  tab: 'leaks',
  shown: 0,
  lastMove: null,
  lang: currentLang(),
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
  // The number, the count and the subtotals all come from this one list: the
  // cards that are still open. A ticked card leaves the list, so it leaves the
  // number and the count with it.
  const open = state.leaks.filter((c) => !state.ticked.has(c.key));
  const provenCards = open.filter((c) => !c.unproven);
  const checkCards = open.filter((c) => c.unproven);
  const sum = (list) => list.reduce((s, c) => s + c.rupeesPerMonth, 0);
  const proven = sum(provenCards);
  const check = sum(checkCards);
  // Only proven money counts as kept: a charge whose cycle is not proven is
  // named as a possibility everywhere else, so it is not claimed here either.
  const kept = state.leaks
    .filter((c) => state.ticked.has(c.key) && !c.unproven)
    .reduce((s, c) => s + c.rupeesPerMonth, 0);
  // Nothing proven but something to check: a zero would read as "you are safe",
  // so the headline says what is true and the potential is named separately.
  const noPattern = proven === 0 && check > 0;
  const allTicked = state.leaks.length > 0 && open.length === 0;
  els.headline.classList.toggle('empty', noPattern);
  if (noPattern) els.total.textContent = '';
  else setTotal(proven, animate);
  if (noPattern) els.sub.textContent = T('head.noPattern');
  else if (allTicked) els.sub.textContent = T('head.allTicked');
  else if (state.leaks.length) els.sub.textContent = T(open.length === 1 ? 'head.leaksOne' : 'head.leaks', { count: open.length, debits: state.chargeCount });
  else els.sub.textContent = T('head.none', { debits: state.chargeCount });
  els.kept.hidden = kept === 0;
  els.kept.textContent = T('head.kept', { amount: rupees(kept) });
  // The number above is only what a clear pattern proves. Money that may be
  // leaving is named separately, so the big number never overstates.
  els.split.hidden = check === 0;
  els.split.textContent = check ? T(proven ? 'head.split' : 'head.splitNone', { proven: rupees(proven), check: rupees(check) }) : '';
  els.year.textContent = proven ? T('head.year', { amount: rupees(proven * 12) }) : '';
  els.yearCheck.hidden = check === 0;
  els.yearCheck.textContent = check ? T(proven ? 'head.yearCheck' : 'head.yearCheckOnly', { amount: rupees(check * 12) }) : '';
}

// A leak the reader has ticked off is done: it leaves the dated list and its
// reminder goes with it, so the two tabs never disagree.
function visibleUpcoming() {
  return state.upcoming.filter((u) => !(u.kind === 'cancel' && state.ticked.has(u.key)));
}

function updateCounts() {
  // The badge counts what the list shows: a ticked card is done, not open, so
  // the badge and the line above it come from the same cards.
  els.countLeaks.textContent = String(state.leaks.filter((c) => !state.ticked.has(c.key)).length);
  els.countDays.textContent = String(visibleUpcoming().length);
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

function groupHead(label, amount) {
  const head = document.createElement('p');
  head.className = 'group-head';
  head.textContent = `${label} \u00b7 ${T('amount.perMonth', { amount: rupees(amount) })}`;
  return head;
}

function renderLeaks() {
  els.cancels.innerHTML = '';
  // Three groups, and every header's number is the sum of the cards drawn
  // under it. A ticked card moves to the ticked group, so a subtotal can never
  // count a card that the headline has already dropped.
  const open = state.leaks.filter((c) => !state.ticked.has(c.key));
  const provenCards = open.filter((c) => !c.unproven);
  const checkCards = open.filter((c) => c.unproven);
  const tickedCards = state.leaks.filter((c) => state.ticked.has(c.key));
  const sum = (list) => list.reduce((s, c) => s + c.rupeesPerMonth, 0);
  const groups = [
    [T('head.groupProven'), provenCards],
    [T('head.groupCheck'), checkCards],
    [T('head.groupTicked'), tickedCards],
  ].filter(([, list]) => list.length);
  let i = 0;
  for (const [label, list] of groups) {
    els.cancels.appendChild(groupHead(label, sum(list)));
    for (const c of list) {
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
      i++;
      els.cancels.appendChild(el);
    }
  }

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
        <span class="tick-text"></span>
      </label>
      <span class="name"></span>
      <span class="amount"></span>
    </div>
    <p class="why"></p>
    <pre></pre>
    <div class="acts">
      <button class="ghost copy" type="button"><svg class="ic"><use href="#i-copy"/></svg><span></span></button>
      <button class="ghost play" type="button" title="Hear it read out by Sarvam"><svg class="ic"><use href="#i-play"/></svg><span></span></button>
    </div>
    <details class="firm">
      <summary></summary>
      <pre class="firm-text"></pre>
      <button class="ghost copy-firm" type="button"><svg class="ic"><use href="#i-copy"/></svg><span></span></button>
    </details>
    <details class="evidence">
      <summary></summary>
      <ul class="evidence-list"></ul>
    </details>
    <details class="how-cancel">
      <summary></summary>
      <ol>
        <li></li>
        <li></li>
        <li></li>
      </ol>
      <p></p>
    </details>`;

  el.querySelector('.tick-text').textContent = T('card.tick');
  el.querySelector('.copy span').textContent = T('card.copy');
  el.querySelector('.play span').textContent = T('card.listen');
  el.querySelector('.play').title = T('a11y.listen');
  el.querySelector('.play').setAttribute('aria-label', T('a11y.listen'));
  el.querySelector('.firm summary').textContent = T('card.firm.summary');
  el.querySelector('.copy-firm span').textContent = T('card.firm.copy');
  el.querySelector('.evidence summary').textContent = T('card.evidence.summary');
  el.querySelector('.how-cancel summary').textContent = T('card.how.summary');
  const howItems = el.querySelectorAll('.how-cancel ol li');
  howItems[0].textContent = T('card.how.1');
  howItems[1].textContent = T('card.how.2');
  howItems[2].textContent = T('card.how.3');
  el.querySelector('.how-cancel p').textContent = T('card.how.rule');
  el.querySelector('.name').textContent = c.merchant;
  el.querySelector('.amount').textContent = c.unproven
    ? T('amount.possible', { amount: rupees(c.rupeesPerMonth) })
    : T('amount.perMonth', { amount: rupees(c.rupeesPerMonth) });
  // Hindi sentences end in a danda, so they get no Latin full stop added.
  const sentence = (t) => (t && !/[.!?।]$/.test(t) ? `${t}.` : t);
  const bits = [sentence(c.why), c.when, c.priceNote, c.missedNote, c.unprovenNote, c.line].filter(Boolean);
  el.querySelector('.why').textContent = bits.join(' ');
  el.querySelector('pre').textContent = c.preparedText;
  if (c.rail) {
    const chip = document.createElement('span');
    chip.className = 'rail';
    chip.textContent = c.rail.chip;
    chip.title = c.rail.where;
    el.querySelector('.name').after(chip);
  }
  if (c.preparedTextFirm) el.querySelector('.firm-text').textContent = c.preparedTextFirm;
  else el.querySelector('.firm').remove();
  const evList = el.querySelector('.evidence-list');
  for (const e of c.evidence || []) {
    const li = document.createElement('li');
    const date = document.createElement('span');
    date.className = 'ev-date';
    date.textContent = e.date ? pretty(e.date, state.lang) : 'no date';
    const amount = document.createElement('span');
    amount.className = 'ev-amount';
    amount.textContent = rupees(e.amount);
    const raw = document.createElement('span');
    raw.className = 'ev-raw';
    raw.textContent = e.raw;
    li.append(date, amount, raw);
    evList.appendChild(li);
  }
  if (!(c.evidence || []).length) el.querySelector('.evidence').remove();
  if (c.unproven) {
    el.classList.add('unproven');
    const chip = document.createElement('span');
    chip.className = 'chip-check';
    chip.textContent = T('chip.check');
    el.querySelector('.amount').after(chip);
  }

  el.querySelector('.tickbox').addEventListener('change', (e) => {
    // One merchant, every date. A weekly charge has four rows in the next 30
    // days, so ticking its card clears the reminder on all of them, and
    // unticking puts back exactly the reminders that were on before.
    const rows = state.upcoming.filter((u) => u.key === c.key);
    if (e.target.checked) {
      state.ticked.add(c.key);
      state.remindBackup.set(c.key, rows.filter((u) => state.reminded.has(u.id)).map((u) => u.id));
      for (const u of rows) state.reminded.delete(u.id);
    } else {
      state.ticked.delete(c.key);
      for (const id of state.remindBackup.get(c.key) || []) state.reminded.add(id);
      state.remindBackup.delete(c.key);
    }
    renderLeaks();
    renderTimeline();
    // No count-up on a tick: the reader is watching one card, and a number
    // passing through values it does not mean reads as a wrong number.
    updateHead(false);
  });

  const playBtn = el.querySelector('.play');
  if (API) playBtn.addEventListener('click', () => playAloud(c.preparedText, playBtn));
  else playBtn.remove();

  const firmBtn = el.querySelector('.copy-firm');
  if (firmBtn) {
    const firmLabel = firmBtn.querySelector('span');
    firmBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(c.preparedTextFirm);
        firmLabel.textContent = T('card.copied');
      } catch {
        firmLabel.textContent = T('card.copyfail');
      }
      setTimeout(() => (firmLabel.textContent = T('card.firm.copy')), 1600);
    });
  }

  const copyBtn = el.querySelector('.copy');
  const copyLabel = copyBtn.querySelector('span');
  copyBtn.addEventListener('click', async () => {
    // The element is captured before the await: after it, the event's own
    // reference is no longer safe to read.
    try {
      await navigator.clipboard.writeText(c.preparedText);
      copyLabel.textContent = T('card.copied');
    } catch {
      copyLabel.textContent = T('card.copyfail');
    }
    setTimeout(() => (copyLabel.textContent = T('card.copy')), 1600);
  });

  return el;
}

function moveCard(m) {
  const el = document.createElement('article');
  el.className = 'card move';
  el.innerHTML = '<div class="who"><span class="name"></span><span class="amount">move it</span></div><p class="why"></p>';
  el.querySelector('.name').textContent = m.merchant;
  el.querySelector('.why').textContent = `${m.why}. Ask for the debit date to move from ${pretty(m.from, state.lang)} to the ${m.toDay}th.`;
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
        <button class="ghost promote" type="button"></button>
      </div>`;
    li.querySelector('.name').textContent = c.merchant;
    li.querySelector('.amount').textContent = T('amount.perMonth', { amount: rupees(c.rupeesPerMonth) });
    li.querySelector('.why').textContent = [c.why, c.nextLabel].filter(Boolean).join('. ');
    li.querySelector('.keep').textContent = kept ? T('chosen.kept') : T('chosen.keep');
    li.querySelector('.promote').textContent = T('chosen.promote');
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
  // Every dated debit of that merchant moves with the card, not just the first.
  for (const u of state.upcoming) if (u.key === key) u.kind = 'cancel';
  state.lastMove = { key, index: i, item };
  renderLeaks();
  renderChosen();
  renderTimeline();
  updateHead(false);
  showTab('leaks');
  showUndo(T('undo.moved', { merchant: item.merchant }));
}

// One step back. Moving a bill into the leaks is the reader's call, so it has
// to be undoable without reloading the page.
function showUndo(message) {
  els.undoText.textContent = message;
  els.undoBar.hidden = false;
}

function hideUndo() {
  els.undoBar.hidden = true;
  state.lastMove = null;
}

function undoMove() {
  const last = state.lastMove;
  if (!last) return;
  const i = state.leaks.findIndex((c) => c.key === last.key);
  if (i >= 0) state.leaks.splice(i, 1);
  state.ticked.delete(last.key);
  // Undo has to put the reminders back exactly as they were, the same way
  // unticking a card does, or a bill returns with every date silenced.
  for (const id of state.remindBackup.get(last.key) || []) state.reminded.add(id);
  state.remindBackup.delete(last.key);
  state.chosen.splice(Math.min(last.index, state.chosen.length), 0, last.item);
  for (const u of state.upcoming) if (u.key === last.key) u.kind = 'chosen';
  hideUndo();
  renderLeaks();
  renderChosen();
  renderTimeline();
  updateHead(false);
  showTab('chosen');
}

/* ---------- next 30 days ---------- */

function tomorrow() {
  const t = new Date(Date.parse(localToday() + 'T00:00:00Z') + 86400000);
  return t.toISOString().slice(0, 10);
}

function renderTimeline() {
  els.timeline.innerHTML = '';
  const rows = visibleUpcoming();
  for (const u of rows) {
    const li = document.createElement('li');
    li.className = 'day-row';
    li.dataset.key = u.key;
    li.dataset.id = u.id;
    li.innerHTML = `
      <span class="day"></span>
      <span class="name"></span>
      <span class="amount"></span>
      <span class="tag"></span>
      <label class="remind"><input type="checkbox"${state.reminded.has(u.id) ? ' checked' : ''} /><span>${T('row.remind')}</span></label>`;
    li.querySelector('.day').textContent = pretty(u.date, state.lang);
    if (u.date === tomorrow()) {
      li.classList.add('due-soon');
      const soon = document.createElement('span');
      soon.className = 'due-chip';
      soon.textContent = T('chip.due');
      li.querySelector('.day').after(soon);
    }
    li.querySelector('.name').textContent = u.merchant;
    // A reminder lands two days before a dated debit, three before an expected
    // one. If that day is already past, no alarm can reach the reader first,
    // and the row says so instead of promising one.
    const lead = u.isEstimate ? 3 : 2;
    const alarmDay = new Date(Date.parse(`${u.date}T00:00:00Z`) - lead * 86400000).toISOString().slice(0, 10);
    // The same rule the calendar file uses: the alarm is 09:00 local on that
    // day, and the warning only shows when that moment has already gone.
    if (new Date(`${alarmDay}T09:00:00`).getTime() <= Date.now()) {
      li.classList.add('late-alarm');
      const late = document.createElement('span');
      late.className = 'late-chip';
      late.textContent = T('row.lateAlarm');
      li.appendChild(late);
    }
    // The dated row is about one debit, so it shows that debit, not the
    // monthly equivalent of a weekly charge.
    li.querySelector('.amount').textContent = u.amount != null ? T('amount.debit', { amount: rupees(u.amount) }) : T('amount.perMonth', { amount: rupees(u.rupeesPerMonth) });
    const tag = li.querySelector('.tag');
    tag.textContent = (u.kind === 'cancel' ? T('tag.leak') : T('tag.chosen')) + (u.repeat ? ` · ${T('days.repeat')}` : '');
    tag.classList.add(u.kind === 'cancel' ? 'tag-leak' : 'tag-chosen');
    li.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) state.reminded.add(u.id);
      else state.reminded.delete(u.id);
      els.icsDays.hidden = !state.upcoming.some((x) => state.reminded.has(x.id));
    });
    els.timeline.appendChild(li);
  }
  els.daysEmpty.hidden = rows.length > 0;
  els.icsDays.hidden = !rows.some((x) => state.reminded.has(x.id));
  updateCounts();
  scheduleLateRefresh();
}

// The warning depends on the clock, so a tab left open would keep an old
// answer. Two things keep it honest: the next cutoff moment wakes the list up
// by itself, and coming back to the tab redraws it.
let lateTimer = null;
function scheduleLateRefresh() {
  if (lateTimer) {
    clearTimeout(lateTimer);
    lateTimer = null;
  }
  const now = Date.now();
  const moments = state.upcoming
    .map((u) => {
      const lead = u.isEstimate ? 3 : 2;
      const day = new Date(Date.parse(`${u.date}T00:00:00Z`) - lead * 86400000).toISOString().slice(0, 10);
      return new Date(`${day}T09:00:00`).getTime();
    })
    .filter((t) => t > now)
    .sort((a, b) => a - b);
  document.body.dataset.nextCutoff = moments.length ? new Date(moments[0]).toISOString() : '';
  if (!moments.length) return;
  // Timers cap out around 24.8 days; a later wake-up just re-renders early and
  // schedules again.
  const delay = Math.min(moments[0] - now + 1000, 2147483000);
  lateTimer = setTimeout(() => renderTimeline(), delay);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !els.result.hidden) renderTimeline();
});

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
  const items = visibleUpcoming()
    .filter((u) => state.reminded.has(u.id))
    .map((u) => ({ merchant: u.merchant, date: u.date, isEstimate: u.isEstimate }));
  downloadIcs(remindersIcs(items));
});

/* ---------- input ---------- */

// The sample is written with fixed dates so the demo reads the same every time.
// Shifting them by whole days keeps that shape while stopping the sample from
// looking like last quarter's news: the announced charge lands a few days out.
const DAY = 86400000;
function relativeSample(lines) {
  const toMs = (d) => {
    const [dd, mm, yy] = d.split('-').map(Number);
    return Date.UTC(2000 + yy, mm - 1, dd);
  };
  const fmt = (ms) => {
    const t = new Date(ms);
    return [String(t.getUTCDate()).padStart(2, '0'), String(t.getUTCMonth() + 1).padStart(2, '0'), String(t.getUTCFullYear() % 100).padStart(2, '0')].join('-');
  };
  const dates = [];
  for (const line of lines) for (const d of line.match(/\b\d{2}-\d{2}-\d{2}\b/g) || []) dates.push(d);
  if (!dates.length) return lines;
  const newest = Math.max(...dates.map(toMs));
  const today = Date.parse(localToday() + 'T00:00:00Z');
  const shift = today + 5 * DAY - newest;
  return lines.map((line) => line.replace(/\b\d{2}-\d{2}-\d{2}\b/g, (d) => fmt(toMs(d) + shift)));
}

async function loadSample() {
  const res = await fetch('/fixtures/statements.json');
  const fixtures = await res.json();
  const pick = fixtures.find((f) => f.id === 'demo-household') || fixtures[0];
  els.sms.value = relativeSample(pick.sms).join('\n');
  els.note.hidden = true;
}

els.undoBtn.addEventListener('click', undoMove);

// Switch language: static labels first, then the report is rebuilt from the same
// messages so every card speaks the new language. Numbers never change.
function applyLang(lang, rerun = true) {
  state.lang = isLang(lang) ? lang : 'en';
  document.documentElement.lang = state.lang;
  try {
    localStorage.setItem(LANG_KEY, state.lang);
  } catch {
    /* private mode: the choice lasts this visit */
  }
  if (els.lang) els.lang.value = state.lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = T(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = T(el.dataset.i18nPlaceholder);
  // Names that only screen readers read: the language picker, the tab list, the
  // microphone button. They change with the language like everything else.
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', T(el.dataset.i18nAria));
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = T(el.dataset.i18nTitle);
  setRead(recorder.isRecording() ? 'Stop' : T('btn.speak'));
  if (rerun && !els.result.hidden) {
    const ticked = new Set(state.ticked);
    const kept = new Set(state.kept);
    const reminded = new Set(state.reminded);
    els.go.click();
    state.ticked = ticked;
    state.kept = kept;
    state.reminded = reminded;
    renderLeaks();
    renderChosen();
    renderTimeline();
    updateHead(false);
  }
}

els.lang.addEventListener('change', (e) => applyLang(e.target.value));

// A share line with the number and the count, and nothing else: no merchant,
// no bank, no date.
els.share.addEventListener('click', async () => {
  const open = state.leaks.filter((c) => !state.ticked.has(c.key));
  const provenCards = open.filter((c) => !c.unproven);
  const checkCards = open.filter((c) => c.unproven);
  const sum = (list) => list.reduce((s, c) => s + c.rupeesPerMonth, 0);
  const proven = sum(provenCards);
  const check = sum(checkCards);
  // The count is the number of cards behind the amount, never the number of
  // cards on the page, so the sentence cannot claim three subscriptions for a
  // figure that two of them make up.
  const count = provenCards.length;
  const line = proven
    ? T(count === 1 ? 'share.lineOne' : 'share.line', { amount: rupees(proven), count }) +
      (check ? ` ${T('share.lineCheck', { amount: rupees(check) })}` : '')
    : check
      ? T('share.lineNone', { amount: rupees(check) })
      : T('share.lineNothing');
  const label = els.share.querySelector('span');
  try {
    await navigator.clipboard.writeText(line);
    label.textContent = T('card.copied');
  } catch {
    label.textContent = T('card.copyfail');
  }
  setTimeout(() => (label.textContent = T('share.button')), 1600);
});

els.sample.addEventListener('click', () => {
  // One click, one report: filling the box and stopping would leave a visitor
  // staring at the sample with no number.
  loadSample()
    .then(() => els.go.click())
    .catch(() => {
      els.note.hidden = false;
      els.note.textContent = T('note.sampleFail');
    });
});

const recorder = createRecorder({
  onText: (text) => {
    els.sms.value = (els.sms.value ? els.sms.value + '\n' : '') + text;
    setRead(T('btn.speak'));
  },
  onState: (state_, message) => {
    els.note.hidden = false;
    if (state_ === 'recording') els.note.textContent = T('note.recording');
    else if (state_ === 'reading') els.note.textContent = T('note.reading');
    else if (state_ === 'done') els.note.textContent = T('note.done');
    else if (state_ === 'error') els.note.textContent = message;
  },
});

els.read.addEventListener('click', async () => {
  if (recorder.isRecording()) {
    recorder.stop();
    setRead(T('btn.speak'));
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    els.note.hidden = false;
    els.note.textContent = T('note.noRecorder');
    return;
  }
  try {
    await recorder.start();
    setRead('Stop');
  } catch (err) {
    els.note.hidden = false;
    const name = err && err.name;
    els.note.textContent =
      name === 'NotAllowedError'
        ? T('note.noPermission')
        : name === 'NotFoundError'
          ? T('note.noMic')
          : T('note.micFail');
  }
});

els.go.addEventListener('click', () => {
  const text = els.sms.value.trim();
  if (!text) {
    els.note.hidden = false;
    els.note.textContent = T('note.empty');
    return;
  }
  els.note.hidden = true;
  const charges = parseStatements(text);
  const candidates = detectCandidates(charges);
  const { flagged, dropped } = decide(candidates, new Map()); // no model signal: the rules decide
  const plan = buildPlan({ flagged, dropped, charges, dateClash: findDateClash(charges), explanations: explanationsFor(flagged), lang: state.lang });

  state.leaks = plan.cancels;
  state.chosen = plan.committed;
  state.upcoming = plan.upcoming;
  state.moves = plan.moves;
  state.chargeCount = charges.length;
  state.ticked = new Set();
  state.kept = new Set();
  state.reminded = new Set(plan.upcoming.map((u) => u.id));
  state.remindBackup = new Map();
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
      body: JSON.stringify({ text, lang: speechLangOf(state.lang) }),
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

// The page opens in the reader's saved language, English by default.
applyLang(state.lang, false);
