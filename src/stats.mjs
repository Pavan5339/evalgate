// Statistical primitives for comparing two systems on a shared evaluation set.
// Everything here is deterministic given a seed so results are reproducible.

/** Deterministic PRNG (mulberry32) so bootstrap runs are reproducible. */
export function rng(seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Mean of a numeric array. */
export function mean(xs) {
  if (xs.length === 0) return 0
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

/**
 * Paired bootstrap over items.
 * items: [{a: 0|1, b: 0|1}] where 1 means the system got the item right.
 * Returns the observed delta (b - a) and the percentile confidence interval.
 */
export function pairedBootstrap(items, { iterations = 2000, alpha = 0.05, seed = 42 } = {}) {
  const n = items.length
  if (n === 0) return { delta: 0, ciLow: 0, ciHigh: 0, iterations }
  const rand = rng(seed)
  const deltas = new Array(iterations)
  for (let i = 0; i < iterations; i++) {
    let sumA = 0
    let sumB = 0
    for (let j = 0; j < n; j++) {
      const k = Math.floor(rand() * n)
      sumA += items[k].a
      sumB += items[k].b
    }
    deltas[i] = (sumB - sumA) / n
  }
  deltas.sort((x, y) => x - y)
  const lo = Math.floor((alpha / 2) * iterations)
  const hi = Math.min(iterations - 1, Math.ceil((1 - alpha / 2) * iterations) - 1)
  const observed = (mean(items.map((x) => x.b)) - mean(items.map((x) => x.a)))
  return { delta: observed, ciLow: deltas[lo], ciHigh: deltas[hi], iterations }
}

/**
 * McNemar's exact test on the discordant pairs.
 * This is the right test when both systems answer the same items:
 * it only looks at items where they disagree.
 */
export function mcnemarExact(items) {
  let b = 0 // A wrong, B right
  let c = 0 // A right, B wrong
  for (const it of items) {
    if (!it.a && it.b) b++
    else if (it.a && !it.b) c++
  }
  const n = b + c
  if (n === 0) return { b, c, pValue: 1 }
  // Two-sided exact binomial test with p = 0.5
  const k = Math.min(b, c)
  let tail = 0
  let binom = 1 // C(n, 0)
  for (let i = 0; i <= k; i++) {
    if (i > 0) binom = (binom * (n - i + 1)) / i
    tail += binom * Math.pow(0.5, n)
  }
  return { b, c, pValue: Math.min(1, 2 * tail) }
}

/**
 * Flake detection: an item is flaky when repeated runs of the same system
 * disagree with each other. runsByItem: { [itemId]: [0|1, 0|1, ...] }
 */
export function flakeStats(runsByItem) {
  const flaky = []
  for (const [id, runs] of Object.entries(runsByItem)) {
    if (runs.length < 2) continue
    const right = runs.filter((r) => r === 1).length
    if (right > 0 && right < runs.length) {
      flaky.push({ id, right, total: runs.length })
    }
  }
  const total = Object.keys(runsByItem).length
  return { flaky, count: flaky.length, total, rate: total ? flaky.length / total : 0 }
}

/** Accuracy per slice, with item counts. */
export function sliceAccuracy(items) {
  const bySlice = new Map()
  for (const it of items) {
    const s = it.slice || "all"
    if (!bySlice.has(s)) bySlice.set(s, [])
    bySlice.get(s).push(it)
  }
  const out = []
  for (const [slice, rows] of bySlice.entries()) {
    out.push({
      slice,
      n: rows.length,
      a: mean(rows.map((r) => r.a)),
      b: mean(rows.map((r) => r.b)),
      delta: mean(rows.map((r) => r.b)) - mean(rows.map((r) => r.a)),
    })
  }
  return out.sort((x, y) => x.slice.localeCompare(y.slice))
}
