# Chhutta

**The money that leaves without asking.**

Paste three months of bank and UPI messages. Chhutta gives you one number (rupees a month that leave on their own), three cancellations to make this week, and a ready message for each one.

Built for the Sarvam Year-End Hackathon, track **Save More Money**.

Live: <https://chhutta.pages.dev/> · Explainer page: <https://chhutta.pages.dev/landing> · Repo: <https://github.com/dannytungadi5/chhutta>

---

## Who it is for

Anyone whose money leaves on a schedule they did not set: a trial that turned into a paid plan, a subscription from two years ago, a price that crept up, a mandate that fires next week. It is built around Indian bank and UPI messages, rupees, and the way mandates are announced before they debit.

## What it does

1. You paste the debit messages from your bank, or record them with Read aloud.
2. Chhutta reads each one: amount, date, who charged, and whether the bank calls it a mandate.
3. It finds the charges that repeat, the trials that turned into full price, the prices that crept up, and the charges that announce themselves before they land.
4. You get one number for the month, a short list of cancellations worth making this week, a message ready to send for each, and a reminder before the next debit.

Bills you chose on purpose (rent, EMI, insurance, school fees, the milk bill) are listed separately and left alone. Chhutta is about money you forgot, not money you planned.

## Why it is different

- **The rules decide, the model does not.** Whether a charge counts as a leak is decided by deterministic rules over the parsed messages. A model can only lower a finding's confidence. It can never create one, so a wrong or empty model makes the report shorter, not wrong. `eval/wrongmodel.mjs` runs a model that is wrong on purpose and checks exactly that.
- **No bank login.** It reads only the text you paste or the audio you record. There is no account to connect and no statement to upload.
- **A message you can send, not a dashboard.** Every finding comes with the cancellation written out and a calendar reminder for the day before the next debit.
- **A hard ceiling on spend.** Every API call is priced before it is made and refused past a cap, so the product cannot quietly run up a bill.

## Run it locally

Node 20 or newer. No install step and no key needed for the core product.

```bash
node web/serve.mjs        # app at http://127.0.0.1:8080, explainer at /landing/index.html
node eval/run.mjs         # detection accuracy over the fixtures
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

There is no build script in this repository. The deployed page at <https://chhutta.pages.dev/> is a single-file build of these sources: the CSS from `web/styles.css` and the modules under `web/` and `core/` are inlined into one `index.html`, and `landing/` is inlined the same way. The sources in this repo are the ones that build reads.

`_worker.js` sits at the root of the deployment next to the static files. It answers `/api/transcribe` and `/api/read` and passes every other request to the static files. The key is a secret on the deployment, set once, not in code.

## What you can check yourself

| Claim | Command | Result on 28 Dec 2026 |
| --- | --- | --- |
| Finds the repeating charges | `node eval/run.mjs` | precision 100%, recall 100% over 10 fixtures |
| Does not flag bills you chose | `node eval/run.mjs` | `committed-bills`: 0 flagged, 3 kept |
| A wrong model cannot invent a finding | `node eval/wrongmodel.mjs` | 20 checks, 0 failed |
| Spend cannot pass the cap | set `CHHUTTA_CAP=0.5` and make a call | refused before the request |

These numbers come from fixtures this project wrote. They are not a measurement on real bank messages, and they are not a claim about accuracy on a real inbox.

## What Chhutta does not do

- **It does not cancel anything for you.** It writes the message, prepares the reminder, and stops there. Cancelling needs your account, which it does not have.
- **It cannot see your bank.** Only the text you paste or the audio you record reaches it.
- **It is not financial advice.** It counts charges. It does not tell you what to want.
- **No outside user yet.** The fixtures are synthetic and written by the person who built this. There is no named user with a date behind any number here, and this README will not pretend otherwise.
- **Voice is unmeasured.** The speech path works end to end, but there is no accuracy number for spoken messages yet, and document input (statement PDFs) is not built.

## Layout

```
core/       parse, detect, decide, plan — no network, no model
adapters/   sarvam/ (network) and mock/ (default)
fixtures/   synthetic bank messages with expected findings
eval/       accuracy and wrong-model checks
web/        the page, plain JavaScript, no framework
landing/    the explainer page
demo/       smoke test, recording and replay helpers, video script
_worker.js  the two Sarvam routes for the deployed page
```
