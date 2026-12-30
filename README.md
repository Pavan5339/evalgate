# EvalGate

A small, dependency-free harness that answers one question about an LLM feature: **did this prompt
change actually make it better, or does it just look better on one lucky run?**

It takes a labelled question set and repeated model outputs for two prompt variants, then reports the
accuracy difference with a paired bootstrap confidence interval, McNemar's exact test on the items where
the two variants disagree, accuracy broken down by question type, and which individual items flip
between runs (flakes). The demo page renders the same numbers.

Everything runs offline from committed JSON. No API key, no network, no paid service at runtime.

## The result it reports

These are the numbers `npm run eval` prints for the data committed in this repository. Nothing here is
hand-written: re-run the command and you get the same output.

```
items=16 runs=2
concise: 65.6%   reasoned: 62.5%
delta=-6.3pp  95% CI [-18.8, 0.0]
McNemar b=0 c=1 p=1.0000
  slice other: n=2 100% -> 100% (0.0pp)
  slice what: n=12 50% -> 42% (-8.3pp)
  slice where: n=1 100% -> 100% (0.0pp)
  slice who: n=1 100% -> 100% (0.0pp)
  flaky concise: 1/16 items flip between runs
  flaky reasoned: 2/16 items flip between runs
```

**The honest reading: unproven.** The "reasoned" prompt scored 6.3 points lower, but the 95% confidence
interval runs from -18.8 to 0.0 points, so it contains zero and the difference is not distinguishable
from noise on 16 items. One item where the variants disagree is not evidence. A harness that reported
"reasoned is worse, -6.3pp" without that interval would be misleading you, which is the whole point of
building this.

Two more things the same run makes visible:

- The drop is concentrated in the `what` slice (12 of the 16 items), not spread evenly.
- 1 of 16 concise items and 2 of 16 reasoned items answered differently across two identical runs of the
  same prompt at temperature 0.7. Any single-run benchmark that ignores this is partly measuring luck.

## The data

- 16 questions from the public SQuAD validation split (`rajpurkar/squad`), fetched once from the
  HuggingFace datasets server and committed in `data/items.json` with their gold answers and a question-type
  slice. `scripts/record.mjs` builds it from the first 16 unique questions of the first 100 rows, so the set
  is reproducible.
- Outputs for two prompt variants, recorded by `scripts/record.mjs` against `openai/gpt-oss-120b` through
  the Groq API at temperature 0.7: `concise` (answer only) and `reasoned` (think, then a line starting
  `Answer:`). Two runs per variant, committed under `data/preds/`.
- The API key is used only by `scripts/record.mjs`, from the `GROQ_API_KEY` environment variable. It is not
  in this repository and is not needed by the tests, the evaluation or the served page.

## How scoring works

An answer is correct when the gold answer appears in the prediction or the prediction appears in the gold
answer, after lowercasing, stripping punctuation and articles, and collapsing whitespace. That is
deliberately lenient for short extractive answers and it is a documented weakness, not a hidden one: it
will accept a verbose answer that contains the right span. Each variant's accuracy is the mean of its
per-run accuracies; the paired tests use a majority vote across runs per item so both variants are compared
on the same items.

## Run it

```bash
npm test        # 10 tests over the statistics, scoring and the end-to-end evaluation
npm run eval    # reads data/, writes public/results.json, prints the numbers above
npm run serve   # serves public/ on http://localhost:8080
```

Docker:

```bash
docker build -t evalgate .
docker run -p 8080:8080 evalgate
```

The image runs the test suite and the evaluation during the build, so a broken statistic fails the build
rather than shipping. The container serves the precomputed `public/results.json` and the demo page with
Node's standard library only.

CI (`.github/workflows/ci.yml`) runs the tests, recomputes the evaluation, checks the page was produced,
builds the image, starts the container and smoke-tests that it serves `/results.json`.

Re-recording the model outputs needs a Groq key and about ten minutes:

```bash
GROQ_API_KEY=... MODEL=openai/gpt-oss-120b CONCURRENCY=1 DELAY_MS=6200 node scripts/record.mjs 16 2
```

The recorder is resumable: it keeps whatever is already on disk and only asks for the missing items, which
matters on a free tier that allows 10 requests a minute and 100 a day per model.

## Limitations, stated plainly

- **16 items is small.** The confidence interval is wide for exactly that reason. This is a harness
  demonstration on a real dataset, not a benchmark result about prompting in general.
- **Two runs per variant.** Enough to detect an item that flips, not enough to estimate a flake rate
  precisely. Three or more would be better; the free-tier request cap is what stopped it at two.
- **One model.** The comparison is between two prompts on `openai/gpt-oss-120b`; nothing here says how the
  prompts behave on another model.
- **Lenient containment scoring** as described above.
- **Temperature 0.7** is fixed in the recorder. That is intentional (it is what makes flakes appear at all)
  but it means the accuracy numbers include sampling noise.

## Layout

```
src/stats.mjs        seeded PRNG, paired bootstrap, McNemar exact, flake stats, slice accuracy
src/evaluate.mjs     scoring, aggregation, writes public/results.json
scripts/record.mjs   builds data/items.json and records model outputs (needs GROQ_API_KEY)
scripts/serve.mjs    dependency-free static server
public/index.html    the demo page, reads results.json
test/                node:test suite
```
