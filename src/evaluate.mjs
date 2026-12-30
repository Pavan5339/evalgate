// EvalGate: compare two variants of an LLM feature on a shared, labelled set.
//
// Inputs (all plain JSON, no services, no network):
//   data/items.json                 [{ id, question, gold, slice }]
//   data/preds/<variant>/run-*.json { [id]: "answer text" }
//
// Output:
//   public/results.json             everything the demo page renders

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs"
import { join, dirname } from "node:path"
import { pairedBootstrap, mcnemarExact, flakeStats, sliceAccuracy, mean } from "./stats.mjs"

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..")

/** Normalise an answer for comparison: case, punctuation, articles, whitespace. */
export function normalise(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\b(a|an|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** A prediction counts as correct when the gold answer appears in it, or vice versa. */
export function isCorrect(prediction, gold) {
  const p = normalise(prediction)
  const g = normalise(gold)
  if (!p || !g) return false
  return p === g || p.includes(g) || g.includes(p)
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

function variantRuns(variantDir) {
  return readdirSync(variantDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => readJson(join(variantDir, f)))
}

export function evaluate({ items, variants }) {
  const variantNames = Object.keys(variants)
  const summary = {}

  for (const name of variantNames) {
    const runs = variants[name]
    const runAccuracies = runs.map((run) => mean(items.map((it) => (isCorrect(run[it.id], it.gold) ? 1 : 0))))
    const runsByItem = {}
    for (const it of items) {
      runsByItem[it.id] = runs.map((run) => (isCorrect(run[it.id], it.gold) ? 1 : 0))
    }
    // Item-level score for the paired tests: majority vote across repeated runs.
    const majority = {}
    for (const it of items) {
      const r = runsByItem[it.id]
      majority[it.id] = r.filter((x) => x === 1).length * 2 > r.length ? 1 : 0
    }
    summary[name] = { runAccuracies, accuracy: mean(runAccuracies), runsByItem, majority }
  }

  const names = variantNames
  const [aName, bName] = names
  const paired = items.map((it) => ({ id: it.id, slice: it.slice, a: summary[aName].majority[it.id], b: summary[bName].majority[it.id] }))

  const comparison = {
    a: aName,
    b: bName,
    accuracyA: summary[aName].accuracy,
    accuracyB: summary[bName].accuracy,
    ...pairedBootstrap(paired),
    mcnemar: mcnemarExact(paired),
    slices: sliceAccuracy(paired),
    flakes: Object.fromEntries(
      names.map((n) => [n, flakeStats(summary[n].runsByItem)])
    ),
  }

  return {
    generatedAt: new Date().toISOString(),
    items: items.length,
    runsPerVariant: variants[aName].length,
    variants: Object.fromEntries(names.map((n) => [n, { accuracy: summary[n].accuracy, runAccuracies: summary[n].runAccuracies }])),
    comparison,
    discordantItems: paired
      .filter((p) => p.a !== p.b)
      .map((p) => ({ id: p.id, slice: p.slice, aCorrect: !!p.a, bCorrect: !!p.b })),
  }
}

export function loadInputs(root = ROOT) {
  const items = readJson(join(root, "data/items.json"))
  const predsDir = join(root, "data/preds")
  const variants = {}
  for (const name of readdirSync(predsDir)) {
    const dir = join(predsDir, name)
    try {
      variants[name] = variantRuns(dir)
    } catch {
      /* not a directory */
    }
  }
  return { items, variants }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { items, variants } = loadInputs()
  const names = Object.keys(variants)
  if (names.length < 2) {
    console.error("Need two variant folders under data/preds/")
    process.exit(1)
  }
  const result = evaluate({ items, variants })
  mkdirSync(join(ROOT, "public"), { recursive: true })
  writeFileSync(join(ROOT, "public/results.json"), JSON.stringify(result, null, 2))
  const c = result.comparison
  console.log(`items=${result.items} runs=${result.runsPerVariant}`)
  console.log(`${c.a}: ${(c.accuracyA * 100).toFixed(1)}%   ${c.b}: ${(c.accuracyB * 100).toFixed(1)}%`)
  console.log(`delta=${(c.delta * 100).toFixed(1)}pp  95% CI [${(c.ciLow * 100).toFixed(1)}, ${(c.ciHigh * 100).toFixed(1)}]`)
  console.log(`McNemar b=${c.mcnemar.b} c=${c.mcnemar.c} p=${c.mcnemar.pValue.toFixed(4)}`)
  for (const s of c.slices) {
    console.log(`  slice ${s.slice}: n=${s.n} ${(s.a * 100).toFixed(0)}% -> ${(s.b * 100).toFixed(0)}% (${(s.delta * 100).toFixed(1)}pp)`)
  }
  for (const [name, f] of Object.entries(c.flakes)) {
    console.log(`  flaky ${name}: ${f.count}/${f.total} items flip between runs`)
  }
}
