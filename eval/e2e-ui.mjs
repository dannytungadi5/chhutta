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
const chosenAmounts = () => page.$$eval('.chosen-row .amount', (els) => els.map((e) => Number(e.textContent.replace(/[^0-9]/g, ''))));
const settle = (ms = 1200) => new Promise((r) => setTimeout(r, ms));

try {
  /* ---------- the sample ---------- */
  await page.goto(`${BASE}/?demo=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('result').hidden && document.querySelectorAll('#cancels .card').length > 0, { timeout: 8000 });
  await settle();

  let cards = await cardAmounts();
  check('sample: three cards', cards.length === 3, `${cards.length}`);
  check('sample: number equals the cards', money(await total()) === cards.reduce((a, b) => a + b, 0), `${await total()} vs ${cards.reduce((a, b) => a + b, 0)}`);
  check('sample: number is 2,267', money(await total()) === 2267, await total());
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
  check('many leaks: number equals the cards', money(await total()) === cards.reduce((a, b) => a + b, 0), `${await total()} vs ${cards.reduce((a, b) => a + b, 0)}`);
  const leakSum = cards.reduce((a, b) => a + b, 0);

  /* ---------- the tick ---------- */
  const first = cards[0];
  await page.click('#cancels .card .tick');
  await settle(900);
  check('tick: number drops by that card', money(await total()) === leakSum - first, `${await total()} after ₹${first}`);
  check('tick: card marked done', await page.$eval('#cancels .card', (el) => el.classList.contains('done')));
  const keptText = await page.$eval('#kept', (el) => el.textContent);
  check('tick: kept line shows the amount', !(await page.$eval('#kept', (el) => el.hidden)) && money(keptText) === first, keptText);

  await page.click('#cancels .card .tick');
  await settle(900);
  check('untick: number comes back', money(await total()) === leakSum, await total());
  check('untick: kept line hidden again', await page.$eval('#kept', (el) => el.hidden));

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
  check('promote: number still equals the cards', after.total === (await cardAmounts()).reduce((a, b) => a + b, 0));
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
  check('reduced motion: exact number, no count-up', money(immediate) === 2267, immediate);
  const delays = await calm.$$eval('#cancels .card', (els) => els.map((e) => e.style.animationDelay));
  check('reduced motion: no stagger delays', delays.every((d) => d === ''), JSON.stringify(delays));
  await calm.close();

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
