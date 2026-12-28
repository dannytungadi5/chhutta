// eval/e2e-ui.mjs — drives the real page in a real browser.
// Checks the number against the cards, the tick, the three tabs, moving a chosen
// bill into the leaks, and that Listen still calls /api/read.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const PORT = 8099;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';

const fixtures = JSON.parse(fs.readFileSync(new URL('../fixtures/statements.json', import.meta.url)));
const many = ['three-subs', 'upcoming-mandate', 'trial-to-paid', 'fee-creep']
  .map((id) => fixtures.find((f) => f.id === id).sms.join('\n'))
  .join('\n');

let pass = 0;
let fail = 0;
function check(name, ok, extra = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
}

const server = spawn('node', ['web/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 700));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});

const errors = [];
let readCalls = 0;
let lastReadBody = '';

// A short silent WAV, so the audio element has something real to play.
const wav = (() => {
  const samples = 800;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf.toString('base64');
})();

const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.setRequestInterception(true);
page.on('request', (req) => {
  if (req.url().endsWith('/api/read')) {
    readCalls++;
    lastReadBody = req.postData() || '';
    req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ audio: wav }) });
    return;
  }
  req.continue();
});

const money = (s) => Number(String(s).replace(/[^0-9]/g, ''));
const total = () => page.$eval('#total', (el) => el.textContent);
const cardAmounts = () => page.$$eval('#cancels .card:not(.move) .amount', (els) => els.map((e) => Number(e.textContent.replace(/[^0-9]/g, ''))));
// The cards whose cycle is proven: the big number is their sum.
const provenAmounts = () => page.$$eval('#cancels .card:not(.move)', (els) => els.filter((e) => !e.classList.contains('unproven')).map((e) => Number(e.querySelector('.amount').textContent.replace(/[^0-9]/g, ''))));
const chosenAmounts = () => page.$$eval('.chosen-row .amount', (els) => els.map((e) => Number(e.textContent.replace(/[^0-9]/g, ''))));
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));

try {
  /* ---------- the sample ---------- */
  await page.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle();

  let cards = await cardAmounts();
  check('sample: three cards', cards.length === 3, `${cards.length}`);
  const provenSum = (list) => list.reduce((a, b) => a + b, 0);
  const proven = await provenAmounts();
  check('sample: number equals the proven cards', money(await total()) === provenSum(proven), `${await total()} vs ${provenSum(proven)}`);
  check('sample: number is 768, the proven part only', money(await total()) === 768, await total());
  const splitFigures = ((await page.$eval('#split', (el) => el.textContent)).match(/[\d,]+/g) || []).map((s) => Number(s.replace(/,/g, '')));
  check(
    'sample: the number plus the potential is every card',
    money(await total()) + (splitFigures[1] || 0) === cards.reduce((a, b) => a + b, 0),
    `${await total()} + ${splitFigures[1]} vs ${cards.reduce((a, b) => a + b, 0)}`,
  );
  check('sample: kept line hidden', await page.$eval('#kept', (el) => el.hidden));
  check('sample: Listen is offered with no build step', !!(await page.$('#cancels .card .play')));
  check('sample: three tab counts', (await page.$eval('#countLeaks', (e) => e.textContent)) === '3' && (await page.$eval('#countChosen', (e) => e.textContent)) === '2');

  /* ---------- more than three leaks ---------- */
  await page.evaluate((text) => {
    document.getElementById('sms').value = text;
    document.getElementById('go').click();
  }, many);
  await settle();
  cards = await cardAmounts();
  check('many leaks: every leak has a card', cards.length === 6, `${cards.length}`);
  check('many leaks: number equals the proven cards', money(await total()) === provenSum(await provenAmounts()), `${await total()}`);
  const leakSum = provenSum(await provenAmounts());

  /* ---------- the tick ---------- */
  const first = cards[0];
  await page.click('#cancels .card .tick');
  await settle(900);
  check('tick: number drops by that card', money(await total()) === leakSum - first, `${await total()} after ₹${first}`);
  check('tick: card marked done', await page.$$eval('#cancels .card.done', (els) => els.length === 1));
  const provenHead = await page.$$eval('#cancels .group-head', (els) => els.map((e) => e.textContent));
  check(
    'tick: the proven subtotal follows the headline',
    provenHead.length > 0 && money(provenHead[0]) === money(await total()),
    `${provenHead[0]} vs ${await total()}`,
  );
  const keptText = await page.$eval('#kept', (el) => el.textContent);
  check('tick: kept line shows the amount', !(await page.$eval('#kept', (el) => el.hidden)) && money(keptText) === first, keptText);

  await page.click('#cancels .card.done .tick');
  await settle(900);
  check('untick: number comes back', money(await total()) === leakSum, await total());
  check('untick: kept line hidden again', await page.$eval('#kept', (el) => el.hidden));

  /* ---------- only unproven money left ---------- */
  // Ticking every proven card leaves only money that may be leaving. A ₹0
  // headline there would read as "you are safe", so the page says it in words.
  await page.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle();
  const provenCards = await page.$$eval('#cancels .card:not(.unproven)', (els) => els.length);
  check('sample: two proven cards and one to check', provenCards === 2 && (await page.$$eval('#cancels .card.unproven', (els) => els.length)) === 1, `${provenCards}`);
  for (let k = 0; k < provenCards; k++) {
    await page.click('#cancels .card:not(.unproven) .tick');
    await settle(700);
  }
  await settle(400);
  check('all unproven: no zero headline', (await page.$eval('#total', (el) => el.textContent)) === '');
  check(
    'all unproven: the line says no pattern is confirmed yet',
    /No monthly pattern is confirmed yet/.test(await page.$eval('#sub', (el) => el.textContent)),
    await page.$eval('#sub', (el) => el.textContent),
  );
  check(
    'all unproven: the potential is still named',
    money(await page.$eval('#split', (el) => el.textContent)) === 1499,
    await page.$eval('#split', (el) => el.textContent),
  );
  for (let k = 0; k < provenCards; k++) {
    await page.click('#cancels .card.done .tick');
    await settle(700);
  }
  await settle(400);
  check('all unproven: untick brings the number back', money(await total()) === 768, await total());
  // Back to the messages the next checks were written against.
  await page.evaluate((text) => {
    document.getElementById('sms').value = text;
    document.getElementById('go').click();
  }, many);
  await settle(900);

  /* ---------- the three tabs ---------- */
  check('tabs: leaks panel open first', await page.$eval('#panel-leaks', (el) => !el.hidden) && (await page.$eval('#panel-days', (el) => el.hidden)));
  await page.click('#tab-days');
  check('tabs: next 30 days opens', await page.$eval('#panel-days', (el) => !el.hidden) && (await page.$eval('#panel-leaks', (el) => el.hidden)));
  const rows = await page.$$eval('#timeline .day-row', (els) => els.map((e) => ({ day: e.querySelector('.day').textContent, name: e.querySelector('.name').textContent })));
  check('tabs: dated rows exist', rows.length > 0, JSON.stringify(rows.slice(0, 3)));
  check('tabs: aria-selected follows', (await page.$eval('#tab-days', (el) => el.getAttribute('aria-selected'))) === 'true');

  await page.click('#tab-chosen');
  check('tabs: bills you chose opens', await page.$eval('#panel-chosen', (el) => !el.hidden));
  check('chosen: empty state shown for messages with no chosen bill', !(await page.$eval('#chosenEmpty', (el) => el.hidden)));

  // Back to the sample: it carries the rent and the insurance, so the third tab
  // has something in it.
  await page.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle();
  await page.click('#tab-chosen');
  const chosen = await chosenAmounts();
  check('chosen: two rows in the sample', chosen.length === 2, `${chosen.length}`);

  /* ---------- keep it, then make one a leak ---------- */
  await page.click('.chosen-row .keep');
  check('chosen: keep it marks the row', await page.$eval('.chosen-row', (el) => el.classList.contains('kept')) && (await page.$eval('.chosen-row .keep', (el) => el.textContent)) === 'Kept');

  const before = { cards: (await cardAmounts()).length, chosen: (await chosenAmounts()).length, total: money(await total()) };
  const promoteAmount = chosen[0];
  await page.click('.chosen-row .promote');
  await settle(1200);
  const after = { cards: (await cardAmounts()).length, chosen: (await chosenAmounts()).length, total: money(await total()) };
  check('promote: one more card', after.cards === before.cards + 1, `${before.cards} -> ${after.cards}`);
  check('promote: one fewer chosen bill', after.chosen === before.chosen - 1, `${before.chosen} -> ${after.chosen}`);
  check('promote: number rises by that bill', after.total === before.total + promoteAmount, `${before.total} + ${promoteAmount} = ${after.total}`);
  check('promote: number still equals the proven cards', after.total === provenSum(await provenAmounts()), `${after.total}`);
  check('promote: lands on the leaks tab', (await page.$eval('#tab-leaks', (el) => el.getAttribute('aria-selected'))) === 'true');

  /* ---------- the promoted bill keeps its date, now tagged as a leak ---------- */
  await page.click('#tab-days');
  const promotedRow = await page.$$eval('#timeline .day-row', (els) => els.map((e) => ({ name: e.querySelector('.name').textContent, tag: e.querySelector('.tag').textContent })));
  const rakesh = promotedRow.find((r) => /RAKESH/i.test(r.name));
  check('promote: the dated row is tagged a leak too', rakesh && rakesh.tag === 'leak', JSON.stringify(rakesh));
  await page.click('#tab-leaks');

  /* ---------- a month with nothing to flag ---------- */
  await page.evaluate((text) => {
    document.getElementById('sms').value = text;
    document.getElementById('go').click();
  }, fixtures.find((f) => f.id === 'clean-month').sms.join('\n'));
  await settle(900);
  check('clean month: number is zero', money(await total()) === 0, await total());
  check('clean month: no cards', (await cardAmounts()).length === 0);
  check('clean month: empty state shown', !(await page.$eval('#leaksEmpty', (el) => el.hidden)));
  check('clean month: calendar button hidden', await page.$eval('#icsLeaks', (el) => el.hidden));
  check('clean month: kept line hidden', await page.$eval('#kept', (el) => el.hidden));
  check('clean month: sub says no leaks', /No leaks found/.test(await page.$eval('#sub', (el) => el.textContent)), await page.$eval('#sub', (el) => el.textContent));

  /* ---------- a month of bills the reader chose ---------- */
  await page.evaluate((text) => {
    document.getElementById('sms').value = text;
    document.getElementById('go').click();
  }, fixtures.find((f) => f.id === 'committed-bills').sms.join('\n'));
  await settle(900);
  check('chosen only: number is zero', money(await total()) === 0, await total());
  check('chosen only: no leak cards', (await cardAmounts()).length === 0);
  await page.click('#tab-chosen');
  const onlyChosen = await chosenAmounts();
  check('chosen only: three rows', onlyChosen.length === 3, `${onlyChosen.length}`);
  await page.click('.chosen-row .promote');
  await settle(1000);
  check('chosen only: promoting one makes a card', (await cardAmounts()).length === 1);
  check('chosen only: number rises from zero', money(await total()) === onlyChosen[0], `${await total()} vs ${onlyChosen[0]}`);

  /* ---------- back to the sample for the rest ---------- */
  await page.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle();

  /* ---------- listen still calls the route ---------- */
  const playBtn = await page.$('#cancels .card .play');
  check('listen: button present', !!playBtn);
  if (playBtn) {
    await playBtn.click();
    await settle(900);
    check('listen: calls /api/read', readCalls === 1, `${readCalls} calls`);
    check('listen: sends the message text', lastReadBody.includes('Cancel my'), lastReadBody.slice(0, 60));
    check('listen: label back to Listen', (await page.$eval('#cancels .card .play span', (el) => el.textContent)) === 'Listen');
    await playBtn.click();
    await settle(400);
    check('listen: second press costs nothing', readCalls === 1, `${readCalls} calls`);
  }

  /* ---------- calendar buttons ---------- */
  check('calendar: leaks button visible', !(await page.$eval('#icsLeaks', (el) => el.hidden)));
  await page.click('#icsLeaks');
  await settle(300);
  check('calendar: leaks button did not throw', errors.length === 0, errors.join(' | '));

  /* ---------- reduced motion ---------- */
  const calm = await browser.newPage();
  await calm.setViewport({ width: 1400, height: 900 });
  await calm.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await calm.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await calm.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  const immediate = await calm.$eval('#total', (el) => el.textContent);
  check('reduced motion: exact number, no count-up', money(immediate) === 768, immediate);
  const delays = await calm.$$eval('#cancels .card', (els) => els.map((e) => e.style.animationDelay));
  check('reduced motion: no stagger delays', delays.every((d) => d === ''), JSON.stringify(delays));
  await calm.close();

  /* ---------- one click on the sample is a whole report ---------- */
  const one = await browser.newPage();
  await one.setViewport({ width: 1400, height: 900 });
  await one.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await one.click('#sample');
  await one.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle(1200);
  check('sample: one click runs the report', money(await one.$eval('#total', (el) => el.textContent)) === 768, await one.$eval('#total', (el) => el.textContent));
  await one.click('#tab-days');
  await settle(300);
  const dayRows = await one.$$eval('#timeline .day-row', (els) => els.map((e) => ({ name: e.querySelector('.name').textContent.trim(), amount: e.querySelector('.amount').textContent.trim() })));
  const cult = dayRows.find((r) => /CULT FIT/i.test(r.name));
  check('next 30 days: the row shows the debit, not the month', !!cult && /1,499/.test(cult.amount) && /debit/.test(cult.amount), JSON.stringify(cult));
  await one.close();

  /* ---------- a finished leak leaves the dated list; a move can be undone ---------- */
  const st = await browser.newPage();
  await st.setViewport({ width: 1400, height: 900 });
  await st.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await st.waitForFunction(() => document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle();

  const daysBefore = Number(await st.$eval('#countDays', (e) => e.textContent));
  const firstName = await st.$eval('#cancels .card .name', (e) => e.textContent.trim());
  await st.click('#cancels .card .tickbox');
  await settle(400);
  const daysAfter = Number(await st.$eval('#countDays', (e) => e.textContent));
  const inDays = await st.$$eval('#timeline .name', (els) => els.map((e) => e.textContent.trim()));
  check('tick: the dated list drops a finished leak', daysAfter === daysBefore - 1 && !inDays.includes(firstName), `${daysBefore}->${daysAfter}, ${firstName}`);

  await st.click('#tab-chosen');
  await settle(300);
  const chosenBefore = await st.$$eval('.chosen-row', (els) => els.length);
  await st.click('.chosen-row .promote');
  await settle(400);
  const leaksAfter = await st.$$eval('#cancels .card', (els) => els.length);
  const undoVisible = await st.$eval('#undoBar', (el) => !el.hidden);
  await st.click('#undoBtn');
  await settle(400);
  const chosenBack = await st.$$eval('.chosen-row', (els) => els.length);
  const leaksBack = await st.$$eval('#cancels .card', (els) => els.length);
  check('move a bill: undo is offered', undoVisible && leaksAfter === 4, `${leaksAfter}`);
  check('move a bill: undo puts it back', chosenBack === chosenBefore && leaksBack === 3, `${chosenBack}/${chosenBefore}, ${leaksBack}`);

  await st.click('#tab-leaks');
  await settle(200);
  await st.click('#cancels .card .copy');
  await settle(300);
  const copyText = await st.$eval('#cancels .card .copy span', (el) => el.textContent);
  check('copy: the label changes after the write', copyText === 'Copied' || copyText === 'Press Ctrl+C', copyText);

  /* ---------- the yearly figure, the rail chip, the evidence, the second message ---------- */
  const yearLine = await st.$eval('#year', (el) => el.textContent.trim());
  const nowTotal = money(await st.$eval('#total', (el) => el.textContent));
  check('head: a yearly figure under the month', nowTotal > 0 && money(yearLine) === nowTotal * 12, `${yearLine} vs ${nowTotal * 12}`);
  const rail = await st.evaluate(() => {
    const card = [...document.querySelectorAll('#cancels .card')].find((c) => /CULT FIT/i.test(c.textContent));
    return card ? (card.querySelector('.rail') || {}).textContent || '' : '';
  });
  check('card: the rail says where to switch it off', /GPay or PhonePe/.test(rail), rail);
  const evidence = await st.evaluate(() => {
    const card = [...document.querySelectorAll('#cancels .card')].find((c) => /CULT FIT/i.test(c.textContent));
    if (!card) return null;
    card.querySelector('.evidence').open = true;
    const rows = [...card.querySelectorAll('.evidence-list li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim());
    return rows;
  });
  check('card: the bank line behind it is shown', Array.isArray(evidence) && evidence.length > 0 && /1,499/.test(evidence[0]), JSON.stringify(evidence && evidence[0]));
  const firm = await st.evaluate(() => {
    const card = [...document.querySelectorAll('#cancels .card')].find((c) => /CULT FIT/i.test(c.textContent));
    return card ? card.querySelector('.firm-text').textContent : '';
  });
  check('card: a second message is ready', /Following up/.test(firm), firm.slice(0, 60));
  await st.click('#share');
  await settle(300);
  const shareLabel = await st.$eval('#share span', (el) => el.textContent);
  check('head: the one-line summary copies', shareLabel === 'Copied' || shareLabel === 'Press Ctrl+C', shareLabel);

  /* ---------- a debit that lands tomorrow is marked ---------- */
  const tm = new Date(Date.now() + 86400000);
  const dd = String(tm.getDate()).padStart(2, '0');
  const mm = String(tm.getMonth() + 1).padStart(2, '0');
  const yy = String(tm.getFullYear() % 100).padStart(2, '0');
  const tomorrowLine = `Rs.1,499.00 will be debited from A/c XX4412 on ${dd}-${mm}-${yy} towards CULT FIT AUTOPAY as per your mandate. To cancel, use the app.`;
  await st.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await st.evaluate((line) => {
    document.getElementById('sms').value = line;
    document.getElementById('go').click();
  }, tomorrowLine);
  await st.waitForFunction(() => document.querySelectorAll('#timeline .day-row').length > 0, { timeout: 8000 });
  await settle(400);
  await st.click('#tab-days');
  await settle(300);
  const due = await st.$$eval('#timeline .due-chip', (els) => els.map((e) => e.textContent.trim()));
  check('next 30 days: a debit due tomorrow is marked', due.includes('due tomorrow'), JSON.stringify(due));

  // A tab left open must not keep yesterday's answer about the warning: the
  // list redraws when the reader comes back, and a timer is set for the next
  // cutoff moment.
  const nextCutoff = await page.evaluate(() => document.body.dataset.nextCutoff || '');
  check('next 30 days: a cutoff wake-up is scheduled', !!nextCutoff && Date.parse(nextCutoff) > Date.now(), nextCutoff);
  const redrawn = await page.evaluate(async () => {
    const row = document.querySelector('#timeline .day-row .day');
    if (!row) return { ok: false };
    row.textContent = 'STALE';
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 400));
    return { ok: (document.querySelector('#timeline .day-row .day') || {}).textContent !== 'STALE' };
  });
  check('next 30 days: coming back to the tab redraws the rows', redrawn.ok);

  /* ---------- 390 px ---------- */
  await st.setViewport({ width: 390, height: 844 });
  await st.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await st.waitForFunction(() => document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle(600);
  const fits = await st.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('.tab'));
    const clipped = tabs.filter((t) => t.getBoundingClientRect().right > window.innerWidth + 1).map((t) => t.textContent.trim());
    const hiddenBadges = tabs.map((t) => t.querySelector('.count')).filter(Boolean).filter((b) => b.getBoundingClientRect().width === 0).length;
    return { count: tabs.length, clipped, hiddenBadges, sideways: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  check('390 px: all three tabs fit', fits.count === 3 && fits.clipped.length === 0, JSON.stringify(fits.clipped));
  check('390 px: every count badge is visible', fits.hiddenBadges === 0, `${fits.hiddenBadges}`);
  check('390 px: the page does not scroll sideways', !fits.sideways);
  await st.close();

  /* ---------- Hindi ---------- */
  const hi = await browser.newPage();
  let hiBody = '';
  hi.on('request', (req) => {
    if (req.url().endsWith('/api/read')) hiBody = req.postData() || '';
  });
  await hi.setViewport({ width: 1200, height: 900 });
  await hi.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await hi.waitForFunction(() => document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle(900);
  const enTotal = money(await hi.$eval('#total', (el) => el.textContent));
  const enDate = await hi.$eval('#cancels .card .amount', (el) => el.textContent);
  await hi.select('#lang', 'hi');
  await settle(1200);
  const hiTotal = money(await hi.$eval('#total', (el) => el.textContent));
  const hiDate = await hi.$eval('#cancels .card .amount', (el) => el.textContent);
  const hiTab = await hi.$eval('#tab-leaks', (el) => el.textContent.trim());
  const hiCopy = await hi.$eval('#cancels .card .copy span', (el) => el.textContent.trim());
  const hiMessage = await hi.$eval('#cancels .card pre', (el) => el.textContent);
  const hiCardCount = await hi.$$eval('#cancels .card', (els) => els.length);
  check('hindi: the number does not change', hiTotal === enTotal && hiTotal === 768, `${enTotal} -> ${hiTotal}`);
  check('hindi: the card amount keeps the same number', (hiDate.match(/[\d,]+/) || [])[0] === (enDate.match(/[\d,]+/) || [])[0], `${enDate} -> ${hiDate}`);
  check('hindi: the card amount has no English suffix', !/\/mo\b/.test(hiDate) && /\/mo\b/.test(enDate), `${enDate} -> ${hiDate}`);
  check('hindi: the same three cards', hiCardCount === 3, `${hiCardCount}`);
  check('hindi: the interface is in Devanagari', /[\u0900-\u097F]/.test(hiTab) && /[\u0900-\u097F]/.test(hiCopy), `${hiTab} / ${hiCopy}`);
  const hiName = await hi.$eval('#cancels .card .name', (el) => el.textContent.trim());
  check('hindi: the cancellation message is in Hindi and keeps the merchant', /[\u0900-\u097F]/.test(hiMessage) && hiMessage.includes(hiName), `${hiName} in ${hiMessage.slice(0, 40)}`);
  const hiWhy = await hi.$eval('#cancels .card .why', (el) => el.textContent);
  check('hindi: the reason on the card is in Hindi', /[\u0900-\u097F]/.test(hiWhy) && !/announces its next debit/.test(hiWhy), hiWhy.slice(0, 50));
  const hiRail = await hi.$eval('#cancels .card .rail', (el) => el.textContent);
  check('hindi: the rail chip is in Hindi', /[\u0900-\u097F]/.test(hiRail), hiRail);
  await hi.click('#cancels .card .play');
  await settle(600);
  check('hindi: Listen asks for a Hindi voice', /hi-IN/.test(hiBody) && /[\u0900-\u097F]/.test(hiBody), hiBody.slice(0, 90));
  await hi.reload({ waitUntil: 'domcontentloaded' });
  await settle(600);
  const remembered = await hi.$eval('#lang', (el) => el.value);
  const hiA11y = await hi.evaluate(() => ({
    lang: document.getElementById('lang').getAttribute('aria-label'),
    tabs: document.querySelector('.tabs').getAttribute('aria-label'),
    speak: document.getElementById('read').getAttribute('title'),
    listen: (document.querySelector('#cancels .card .play') || {}).title || '',
  }));
  const devanagari = (v) => /[\u0900-\u097F]/.test(v || '');
  check('hindi: the language picker announces Hindi', devanagari(hiA11y.lang), hiA11y.lang);
  check('hindi: the tab list announces Hindi', devanagari(hiA11y.tabs), hiA11y.tabs);
  check('hindi: the microphone button announces Hindi', devanagari(hiA11y.speak), hiA11y.speak);
  check('hindi: the Listen button announces Hindi', devanagari(hiA11y.listen), hiA11y.listen);
  check('hindi: the choice is remembered', remembered === 'hi', remembered);
  await hi.close();

  /* ---------- the landing page ---------- */
  const land = await browser.newPage();
  await land.goto(`${BASE}/landing/index.html`, { waitUntil: 'domcontentloaded' });
  const faq = await land.$$eval('.faq details', (els) => els.length);
  check('landing: six questions', faq === 6, `${faq}`);
  const plans = await land.$$eval('.plan', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  check('landing: no watching tier', !plans.some((p) => /Watching/i.test(p)), JSON.stringify(plans));
  const body = await land.$eval('body', (el) => el.innerText);
  check('landing: no promise of a monthly watch', !/New leaks flagged/i.test(body));
  check('landing: price still says 99', /₹99/.test(body));
  await land.close();
} catch (err) {
  fail++;
  console.log('FAIL run —', err && err.message);
  console.log(err && err.stack);
} finally {
  console.log(`\nconsole errors: ${errors.length ? errors.join(' | ') : 'none'}`);
  if (errors.length) fail++;
  console.log(`${pass} passed, ${fail} failed`);
  await browser.close();
  server.kill('SIGTERM');
  process.exit(fail ? 1 : 0);
}
