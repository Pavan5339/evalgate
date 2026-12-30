import test from "node:test"
import assert from "node:assert/strict"
import { pairedBootstrap, mcnemarExact, flakeStats, sliceAccuracy, mean } from "../src/stats.mjs"
import { normalise, isCorrect, evaluate } from "../src/evaluate.mjs"

test("normalise strips case, punctuation and articles", () => {
  assert.equal(normalise("The Eiffel Tower."), "eiffel tower")
  assert.equal(normalise("  a  B "), "b")
})

test("isCorrect accepts containment in either direction", () => {
  assert.ok(isCorrect("Paris", "Paris"))
  assert.ok(isCorrect("The answer is Paris.", "Paris"))
  assert.ok(isCorrect("Paris", "Paris, France"))
  assert.equal(isCorrect("Lyon", "Paris"), false)
  assert.equal(isCorrect("", "Paris"), false)
})

test("pairedBootstrap returns the observed delta with a symmetric-ish interval", () => {
  const items = Array.from({ length: 200 }, () => ({ a: 1, b: 1 }))
  const r = pairedBootstrap(items, { iterations: 500, seed: 7 })
  assert.ok(Math.abs(r.delta) < 1e-9, "no difference when both systems are right")
  assert.ok(r.ciLow <= r.delta && r.delta <= r.ciHigh)
})

test("pairedBootstrap interval excludes zero for a large consistent gain", () => {
  // A wrong on 40 items where B is right; both right elsewhere.
  const items = [
    ...Array.from({ length: 40 }, () => ({ a: 0, b: 1 })),
    ...Array.from({ length: 160 }, () => ({ a: 1, b: 1 })),
  ]
  const r = pairedBootstrap(items, { iterations: 1000, seed: 11 })
  assert.ok(r.delta > 0)
  assert.ok(r.ciLow > 0, `expected CI above zero, got ${r.ciLow}`)
})

test("pairedBootstrap is reproducible for a fixed seed", () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ a: i % 3 === 0 ? 0 : 1, b: i % 5 === 0 ? 0 : 1 }))
  const one = pairedBootstrap(items, { iterations: 300, seed: 3 })
  const two = pairedBootstrap(items, { iterations: 300, seed: 3 })
  assert.deepEqual(one, two)
})

test("mcnemarExact counts only discordant pairs", () => {
  const items = [
    { a: 1, b: 1 },
    { a: 0, b: 0 },
    { a: 0, b: 1 },
    { a: 1, b: 0 },
  ]
  const r = mcnemarExact(items)
  assert.equal(r.b, 1)
  assert.equal(r.c, 1)
  assert.equal(r.pValue, 1)
})

test("mcnemarExact finds significance when one direction dominates", () => {
  const items = [...Array.from({ length: 15 }, () => ({ a: 0, b: 1 })), ...Array.from({ length: 2 }, () => ({ a: 1, b: 0 }))]
  const r = mcnemarExact(items)
  assert.ok(r.pValue < 0.01, `expected p < 0.01, got ${r.pValue}`)
})

test("flakeStats finds items that flip between runs", () => {
  const r = flakeStats({ x: [1, 1, 1], y: [1, 0, 1], z: [0, 0, 0] })
  assert.equal(r.count, 1)
  assert.equal(r.flaky[0].id, "y")
  assert.equal(r.total, 3)
})

test("sliceAccuracy breaks accuracy down by slice", () => {
  const rows = [
    { slice: "easy", a: 1, b: 1 },
    { slice: "easy", a: 1, b: 1 },
    { slice: "hard", a: 0, b: 1 },
  ]
  const out = sliceAccuracy(rows)
  const easy = out.find((s) => s.slice === "easy")
  const hard = out.find((s) => s.slice === "hard")
  assert.equal(easy.a, 1)
  assert.equal(hard.a, 0)
  assert.equal(hard.delta, 1)
})

test("evaluate end to end on a tiny fixture", () => {
  const items = [
    { id: "1", question: "q1", gold: "Paris", slice: "geo" },
    { id: "2", question: "q2", gold: "Lyon", slice: "geo" },
  ]
  const variants = {
    concise: [
      { "1": "Paris", "2": "Nice" },
      { "1": "Paris", "2": "Nice" },
      { "1": "Paris", "2": "Nice" },
    ],
    verbose: [
      { "1": "The answer is Paris.", "2": "Lyon" },
      { "1": "Paris", "2": "Lyon" },
      { "1": "Paris", "2": "Lyon" },
    ],
  }
  const r = evaluate({ items, variants })
  assert.equal(r.items, 2)
  assert.equal(r.runsPerVariant, 3)
  assert.equal(r.variants.concise.accuracy, 0.5)
  assert.equal(r.variants.verbose.accuracy, 1)
  assert.equal(r.comparison.delta, 0.5)
  assert.equal(r.discordantItems.length, 1)
  assert.equal(r.discordantItems[0].id, "2")
})
