// Builds the evaluation set and records real model outputs for two prompt variants.
// Uses a public SQuAD dev subset (via the HuggingFace datasets server) for the questions
// and the Groq API for the outputs. Run once; the recorded outputs are committed so the
// harness and the demo page work offline with no key.
//
// usage: GROQ_API_KEY=... node scripts/record.mjs [items] [runs]

import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs"
import { join, dirname } from "node:path"

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..")
const KEY = process.env.GROQ_API_KEY
const MODEL = process.env.MODEL || "openai/gpt-oss-20b"
const N_ITEMS = Number(process.argv[2] || 24)
const RUNS = Number(process.argv[3] || 3)

if (!KEY) {
  console.error("GROQ_API_KEY required to record outputs")
  process.exit(1)
}

const VARIANTS = {
  concise: (q) => `Answer the question with the shortest correct answer, as a few words. Reply with the answer only, no explanation.\n\nQuestion: ${q}`,
  reasoned: (q) => `Work through the question carefully, then give your final answer. End your reply with a line that starts with "Answer:" followed by the shortest correct answer.\n\nQuestion: ${q}`,
}

function sliceOf(question) {
  const first = question.trim().toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, "")
  if (["who", "whose", "whom"].includes(first)) return "who"
  if (["what", "which"].includes(first)) return "what"
  if (["when"].includes(first)) return "when"
  if (["where"].includes(first)) return "where"
  if (["how"].includes(first)) return "how"
  if (["why"].includes(first)) return "why"
  return "other"
}

async function fetchQuestions(n) {
  const url = `https://datasets-server.huggingface.co/rows?dataset=rajpurkar%2Fsquad&config=plain_text&split=validation&offset=0&length=100`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`dataset fetch failed: ${res.status}`)
  const body = await res.json()
  const rows = body.rows.map((r) => r.row).filter((r) => r && r.question && r.answers && r.answers.text && r.answers.text.length > 0)
  const seen = new Set()
  const items = []
  for (const r of rows) {
    const q = r.question.trim()
    if (seen.has(q)) continue
    seen.add(q)
    items.push({ id: `q${items.length + 1}`, question: q, gold: r.answers.text[0], slice: sliceOf(q) })
    if (items.length >= n) break
  }
  return items
}

function extractAnswer(text, variant) {
  if (variant === "reasoned") {
    const m = String(text).match(/Answer:\s*(.+)/i)
    if (m) return m[1].trim().split("\n")[0]
  }
  return String(text).trim().split("\n")[0]
}

async function ask(prompt) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.7,
        max_tokens: 220,
        messages: [{ role: "user", content: prompt }],
      }),
    })
    if (res.status === 429) {
      // Free tier is 10 requests/minute: honour retry-after and back off instead of dying.
      const retryAfter = Number(res.headers.get("retry-after") || 0)
      await new Promise((r) => setTimeout(r, Math.max(6000, retryAfter * 1000) + 250))
      continue
    }
    if (!res.ok) {
      const t = await res.text()
      throw new Error(`groq ${res.status}: ${t.slice(0, 200)}`)
    }
    const data = await res.json()
    return data.choices?.[0]?.message?.content ?? ""
  }
  throw new Error("rate limited after retries")
}

const items = await fetchQuestions(N_ITEMS)
mkdirSync(join(ROOT, "data"), { recursive: true })
writeFileSync(join(ROOT, "data/items.json"), JSON.stringify(items, null, 2))
console.log(`recorded ${items.length} items, model ${MODEL}`)

for (const [variant, buildPrompt] of Object.entries(VARIANTS)) {
  const dir = join(ROOT, "data/preds", variant)
  mkdirSync(dir, { recursive: true })
  for (let run = 1; run <= RUNS; run++) {
    const target = join(dir, `run-${run}.json`)
    const out = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : {}
    if (Object.keys(out).length >= items.length) { console.log(`skip ${variant}/run-${run}.json (complete)`); continue }
    console.log(`resume ${variant}/run-${run}: ${Object.keys(out).length}/${items.length} already recorded`)
    let done = 0
    const queue = [...items]
    const CONC = Number(process.env.CONCURRENCY || 1)
    const workers = Array.from({ length: CONC }, async () => {
      while (queue.length) {
        const item = queue.shift()
        if (out[item.id] !== undefined) { done++; continue }
        const text = await ask(buildPrompt(item.question))
        await new Promise((r) => setTimeout(r, Number(process.env.DELAY_MS || 6500)))
        out[item.id] = extractAnswer(text, variant)
        writeFileSync(target, JSON.stringify(out, null, 2))
        done++
        if (done % 4 === 0) console.log(`  ${variant} run${run}: ${done}/${items.length}`)
      }
    })
    await Promise.all(workers)
    writeFileSync(join(dir, `run-${run}.json`), JSON.stringify(out, null, 2))
    console.log(`wrote ${variant}/run-${run}.json`)
  }
}
console.log("done")
