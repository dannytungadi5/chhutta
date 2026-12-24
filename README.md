# Chhutta

**The money that leaves without asking.**

Paste three months of bank and UPI messages. Chhutta gives you one number (rupees a month that leave on their own), three cancellations to make this week, and a ready message for each one.

Built for the Sarvam Year-End Hackathon, track **Save More Money**.

---

## What it does

1. You paste the debit messages from your bank, or read them aloud.
2. Chhutta reads each one: amount, date, who charged, and whether the bank calls it a mandate.
3. It finds the charges that repeat, the trials that turned into full price, the prices that crept up, and the charges that announce themselves before they land.
4. You get a number, an action list, and a message you can send.

Bills you chose on purpose (rent, EMI, insurance, school fees, the milk bill) are listed separately and left alone. Chhutta is about money you forgot, not money you planned.

## Try it

```bash
node web/serve.mjs          # app at http://127.0.0.1:8080, landing at /landing/index.html
node eval/run.mjs           # precision and recall over the fixtures
node eval/wrongmodel.mjs    # the model is wrong on purpose; the product must stay safe
node demo/smoke.mjs         # with a key: one cheap call per product, with the cost printed
```

The app and evaluation commands run without an API key. `demo/smoke.mjs` requires an API key because it calls paid APIs.

## What Chhutta does not do

- **It does not cancel anything for you.** It writes the message, prepares the reminder, and stops there. Cancelling needs your account, which it does not have.
- **It cannot see your bank.** It reads only the text you paste or the audio you record.
- **It is not financial advice.** It counts charges. It does not tell you what to want.
- **No outside user yet.** The fixtures are synthetic, written by the person who built this. There is no named user with a date behind any number here, and the README will not pretend otherwise.
- **The rules decide, not the model.** A model can only lower a finding's confidence, never create one. If the model is wrong or returns junk, the product loses findings; it does not gain false ones. `eval/wrongmodel.mjs` checks exactly that.

## Evidence

| What | How to check | Result on 24 Dec 2026 |
| --- | --- | --- |
| Detection accuracy | `node eval/run.mjs` | precision 100%, recall 100% over 10 synthetic fixtures |
| Model can be wrong safely | `node eval/wrongmodel.mjs` | 20 checks, 0 failed |
| Negative cases | fixtures `committed-bills`, `clean-month`, `noise-only` | recurring but chosen bills are not flagged |

These numbers come from fixtures this project wrote. They are not a measurement of real bank messages, and they are not a claim about accuracy on a real inbox. Measuring that needs real statements from a real person who agrees to it, which has not happened yet.

## One recorded run, replayed for free

`demo/record.mjs <fixture>` makes the real calls once and saves the result to `demo/cache/`. The page can then open with `?replay=<fixture>` and show that exact run with no network, so a retake of the demo costs nothing and a dead connection cannot ruin a recording. `demo/replay.mjs` reports what was saved.

No cache file exists yet: it needs a key, and the build has not made a paid call.

## How Sarvam is used

| Product | Where | What breaks without it |
| --- | --- | --- |
| Saaras v4 (speech to text) | `adapters/sarvam/stt.js` | You can only type, not speak, your messages |
| Sarvam 105B | `adapters/sarvam/llm.js` | Findings keep their rule reasons but lose the one plain line |
| Bulbul v4 (narration) | `adapters/sarvam/tts.js` | The report is silent; the written report is unchanged |
| Sarvam Vision (documents) | not wired yet | Statement PDFs are not read; pasted text still works |

Prism is called in `pipeline.mjs` against its documented endpoint (`POST /v2/systemone`). It asks one question per candidate charge: did this person knowingly choose to keep paying it. Its probability can only lower a finding's confidence. It can never create one. There is no setting that changes that.

Neither Prism nor the speech model has been called yet, so neither is counted as used until the first real run.

Spend is capped by `adapters/sarvam/guard.js`: every call is priced before it is made, written to `demo/ledger.jsonl` after, and refused past the cap (25 rupees). The default build makes zero calls.

## Layout

```
core/        parse, detect, decide, plan — no network, no model
adapters/    sarvam/ (network) and mock/ (default)
fixtures/    synthetic bank messages with expected findings
eval/        accuracy and wrong-model checks
web/         the page, one file of plain JavaScript
```

## Status

Working today: parsing, detection, the decision contract, the report, the reminder file, the evaluation, the landing page, and the speech path (browser recording to `POST /api/transcribe`).
Not measured yet: speech input end to end. The code path exists but has not been run against a real key, so there is no accuracy number for spoken messages.
Not built yet: document input, the demo recording.

## Evidence table

One row per claim. The command prints the number in the row.

| Claim | Where | Command | Result (24 Dec 2026) |
| --- | --- | --- | --- |
| Finds repeating charges | `core/detect.js` | `node eval/run.mjs` | 3 of 3 in `three-subs`, 1 of 1 in `mixed-real` |
| Does not flag bills you chose | `core/decide.js` | `node eval/run.mjs` | `committed-bills`: 0 flagged, 3 kept |
| Catches a trial that turned into full price | `core/detect.js` | `node eval/run.mjs` | `trial-to-paid` 1 of 1 |
| Catches a price that crept up | `core/detect.js` | `node eval/run.mjs` | `fee-creep` 1 of 1 |
| Catches a charge before it lands | `core/parse.js` (`will be debited`) | `node eval/run.mjs` | `upcoming-mandate` 1 of 1 |
| A wrong model cannot invent a finding | `core/decide.js` | `node eval/wrongmodel.mjs` | 20 checks, 0 failed |
| Nothing is uploaded | `web/app.js` | open the page, watch the network tab | no request until you press a button |
| Spend cannot pass the cap | `adapters/sarvam/guard.js` | set `CHHUTTA_CAP=0.5`, make a call | refused before the request |

Negative cases, in full: `clean-month` (ordinary month), `noise-only` (no debits at all), `committed-bills` (rent, insurance, school fees), and the credit and refund lines inside `messy`. None of them is ever flagged.
