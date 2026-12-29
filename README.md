# Chhutta

**The money that leaves without asking.**

Paste three months of bank and UPI messages. Chhutta gives you one number (rupees a month that leave on their own), a card for every charge you forgot, the message that cancels each one, and a dated list of what leaves in the next 30 days.

Built for the Sarvam Year-End Hackathon, track **Save More Money**.

Live: <https://chhutta.pages.dev/> · Explainer page: <https://chhutta.pages.dev/landing> · Repo: <https://github.com/dannytungadi5/chhutta> · Demo video: <https://www.youtube.com/shorts/eu2ZevgLd7E>

---

## Who it is for

Anyone whose money leaves on a schedule they did not set: a trial that turned into a paid plan, a subscription from two years ago, a price that crept up, a mandate that fires next week. It is built around Indian bank and UPI messages, rupees, and the way mandates are announced before they debit.

## What it does

1. You paste the debit messages from your bank, or record them with Read aloud.
2. Chhutta reads each one: amount, date, who charged, and whether the bank calls it a mandate.
3. It finds the charges that repeat, the trials that turned into full price, the prices that crept up, and the charges that announce themselves before they land.
4. You get one number for the month, a card for every charge worth cancelling with its message ready to send, a dated list of the next 30 days, and a calendar reminder before each debit.

Bills you chose on purpose (rent, EMI, insurance, school fees, the milk bill) are listed separately and left alone. Chhutta is about money you forgot, not money you planned.

## The report

Three tabs sit under the number. Under the monthly total sits the same money over a year, and one button copies a single line with the amount and the number of leaks and nothing else, so it can be shared without naming a bank or a merchant.

- **Leaks.** One card per finding: what it costs a month, why it was flagged, the next charge date (a real date when a bank message announces it, marked expected when it comes from the pattern), the message to send, and Listen to hear it. Each card also names the payment rail the descriptor reveals and the exact screen to switch it off (`core/rail.js`): Play Store, iPhone Settings, GPay or PhonePe Autopay, or a standing instruction in the bank app. "What this is based on" opens the bank lines behind the card, amount and date included, and "If they push back" holds a second, firmer message for when the first one is ignored. Tick a card once you have cancelled it and the number drops by that amount, with a line underneath showing what you keep. Under each card, "Cancel it in your UPI app" gives the steps and the rule behind them: the bank has to warn you at least 24 hours before a mandate debit, and that warning is also your chance to skip one payment or stop the whole mandate.
- **Next 30 days.** Every debit these messages put a date on, in order, tagged leak or chosen, showing the debit itself rather than a monthly equivalent. A debit due tomorrow is marked. Each row can be ticked for a reminder, and the ticked rows become one calendar file with an alarm at 09:00 your time two days before each debit (three days when the date is an estimate). A reminder whose 09:00 has already passed is left out, because it could not arrive in time, and the row says so.
- **Bills you chose.** Rent, EMI, insurance, school fees, the milk bill. Each row has Keep it and This one is a leak, so the reader's judgement wins over the rule's.

## Languages

English is the default; Hindi is the only other language offered, because it is the only one that is really translated. Every label, the reason on each card, the rail chip, the dates and both cancellation messages come from fixed templates in `core/i18n.js`, not from a model. Amounts, dates and merchant names are inserted as values, so a Hindi report shows exactly the same numbers as the English one, and the language choice is remembered. Listen sends the matching voice language: `hi-IN` for Hindi, `en-IN` for English.

## Why it is different

- **The rules decide, the model does not.** Whether a charge counts as a leak is decided by deterministic rules over the parsed messages. A model can only lower a finding's confidence. It can never create one, so a wrong or empty model makes the report shorter, not wrong. `eval/wrongmodel.mjs` runs a model that is wrong on purpose and checks exactly that.
- **No bank login.** It reads only the text you paste or the audio you record. There is no account to connect and no statement to upload.
- **A message you can send, not a dashboard.** Every finding comes with the cancellation written out, the place it is really cancelled (the UPI app where the mandate was set up), and a calendar reminder at 09:00 two days before the next debit, or none when that morning has already passed.
- **A ceiling on spend, on both paths.** The demo and adapter scripts price every call before they make it and refuse anything past `CHHUTTA_CAP`. The deployed worker carries its own ceiling: a per-source limit per minute, a daily call count and a daily rupee ceiling, priced from Sarvam's list prices before each call, and a refused call answers 429 with a `retry-after`. Those counters live in the colo cache, so they are per data centre rather than global; that is said here rather than implied otherwise. They are read and then written rather than updated atomically, so two calls landing in the same instant can overshoot a ceiling by one call's price. The page also caches each answer, so pressing Listen twice costs nothing.

## Run it locally

Node 20 or newer. No install step and no key needed for the core product.

```bash
node web/serve.mjs        # app at http://127.0.0.1:8080, explainer at /landing/index.html
node eval/run.mjs         # detection accuracy over the fixtures
node eval/plan-unit.mjs   # the plan: one card per finding, the number equals the cards
node eval/limits-unit.mjs # the per-source rate limit and the daily voice budget
node eval/i18n-unit.mjs   # Hindi says the same numbers as English
node eval/wrongmodel.mjs  # the model is wrong on purpose; the product must stay safe
node demo/smoke.mjs       # with a key: one cheap call per product, with the cost printed
```

The app and both evaluation scripts run without a key. `demo/smoke.mjs` needs a key because it calls paid APIs.

## Voice, and the environment variables behind it

Typing and pasting work with no key. Two features call Sarvam, and both are off until a key is present: **Read aloud** (records a voice note and turns it into text) and **Listen** on a finding (reads the cancellation message out loud).

| Variable | Used by | What it does | Default |
| --- | --- | --- | --- |
| `SARVAM_API_KEY` | local server, deployed worker | The Sarvam API key. Without it the two voice routes answer with a plain error and everything else still works. | unset |
| `CHHUTTA_LANG` | local server, worker | Language code sent with a recording. The worker sends `unknown` so the model detects it; the local server defaults to `hi-IN`. | `unknown` / `hi-IN` |
| `CHHUTTA_STT_MODE` | worker | Transcription mode. `translit` returns Latin letters, which is the only form the parser on the page can read. | `translit` |
| `CHHUTTA_CAP` | adapters, pipeline | Spend ceiling in rupees for the local pipeline. A call that would pass it is refused before the request. | `25` |
| `CHHUTTA_RATE_PER_MINUTE` | worker, local server | Voice calls one source may make in a minute. Past it the route answers 429. | `6` |
| `CHHUTTA_DAILY_CALLS` | worker, local server | Voice calls the whole site may make in a day, across sources. | `200` |
| `CHHUTTA_DAILY_RUPEES` | worker, local server | Rupee ceiling for one day of voice, priced from Sarvam's list prices before each call. | `25` |
| `CHHUTTA_TTS_MODELS` | adapters | Preferred narration models, in order. | `bulbul:v4-pro,bulbul:v4-flash` |
| `CHHUTTA_AUDIO_SECONDS` | adapters | Clip length used to price a transcription before it is made. | `60` |
| `PORT` | local server | Port for `web/serve.mjs`. | `8080` |

No key is in this repository, and none is written to any file.

## The two Sarvam routes

| Route | Model | What it does | Where the code is |
| --- | --- | --- | --- |
| `POST /api/transcribe` | Saaras v4 (speech to text) | Takes the audio clip the page records and returns the transcript, which is appended to the message box. | `_worker.js` (deployed), `web/serve.mjs` + `adapters/sarvam/stt.js` (local) |
| `POST /api/read` | Bulbul v4 Flash (text to speech) | Takes one cancellation message and returns audio for the Listen button. | `_worker.js` (deployed), `adapters/sarvam/tts.js` (local) |

The deployed worker is the only place that holds the key at runtime: it reads it from the environment on each request and never sends it to the page. The page caches one spoken copy per message per visit, so pressing Listen twice costs nothing.

Two more adapters exist for work that runs outside the page: `adapters/sarvam/llm.js` (one plain sentence per finding, used by the local pipeline) and `adapters/sarvam/prism.js` (one yes/no question per candidate charge: did this person knowingly choose to keep paying it). Prism's answer can only lower a finding's confidence.

## Deploying the page

There is no build step. The repository is the site: `index.html` at the root is the app, `landing/index.html` answers `/landing`, `core/` and `web/` hold the modules the page loads, `fixtures/` holds the sample, and `_worker.js` sits next to them. Upload the repository as it is and it works.

`_worker.js` answers `/api/transcribe` and `/api/read` and passes every other request to the static files. Both routes are metered before they reach Sarvam: a per-source limit per minute, a daily call count and a daily rupee ceiling, all set from the environment. A refused call answers 429 with a plain sentence and a `retry-after`, and the page shows it. The counters live in the colo cache, so they are per data centre rather than global; that is enough to stop a script from draining the account, and it is said here rather than implied otherwise. The key is a secret on the deployment, set once, not in code. The page sets `window.__CHHUTTA_API__` in `index.html` before it loads `web/app.js`, so Listen is offered with no build in between.

## What you can check yourself

| Claim | Command | Result on 28 Dec 2026 |
| --- | --- | --- |
| Finds the repeating charges | `node eval/run.mjs` | precision 100%, recall 100% over 16 fixtures |
| Does not flag bills you chose | `node eval/run.mjs` | `committed-bills`: 0 flagged, 3 kept |
| A wrong model cannot invent a finding | `node eval/wrongmodel.mjs` | 32 checks, 0 failed |
| Spend cannot pass the cap | set `CHHUTTA_CAP=0.5` and make a call | refused before the request |
| Every leak gets a card, and the number equals the cards | `node eval/plan-unit.mjs` | 107 checks, 0 failed |
| Hindi says the same numbers as English | `node eval/i18n-unit.mjs` | 22 checks, 0 failed |
| The page works end to end, in both languages | `node eval/e2e-ui.mjs` (needs `puppeteer-core`) | 89 checks, 0 failed |
| The speech routes cannot be drained | `node eval/limits-unit.mjs` | 20 checks, 0 failed |

These numbers come from fixtures this project wrote. They are not a measurement on real bank messages, and they are not a claim about accuracy on a real inbox.

## What Chhutta does not do

- **It does not cancel anything for you.** It writes the message, prepares the reminder, and stops there. Cancelling needs your account, which it does not have.
- **It cannot see your bank.** Only the text you paste or the audio you record reaches it.
- **It is not financial advice.** It counts charges. It does not tell you what to want.
- **No outside user yet.** The fixtures are synthetic and written by the person who built this. There is no named user with a date behind any number here, and this README will not pretend otherwise.
- **Voice is unmeasured.** The speech path works end to end, but there is no accuracy number for spoken messages yet, and document input (statement PDFs) is not built.

## Layout

```
index.html  the app page
core/       parse, detect, decide, plan — no network, no model
adapters/   sarvam/ (network) and mock/ (default)
fixtures/   synthetic bank messages with expected findings
eval/       accuracy and wrong-model checks
web/        the page's JavaScript and CSS, plain, no framework
landing/    the explainer page
demo/       smoke test, recording and replay helpers, video script
_worker.js  the two Sarvam routes for the deployed page
```
