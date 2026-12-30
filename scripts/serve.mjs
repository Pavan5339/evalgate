// Tiny static server: no dependencies, serves the precomputed results and the demo page.
import { createServer } from "node:http"
import { readFileSync, existsSync } from "node:fs"
import { join, extname, dirname } from "node:path"

const ROOT = join(dirname(new URL(import.meta.url).pathname), "..", "public")
const PORT = process.env.PORT || 8080
const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" }

createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0]
  const rel = urlPath === "/" ? "/index.html" : urlPath
  const file = join(ROOT, rel)
  if (!file.startsWith(ROOT) || !existsSync(file)) {
    res.writeHead(404, { "content-type": "text/plain" })
    res.end("not found")
    return
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" })
  res.end(readFileSync(file))
}).listen(PORT, () => console.log(`evalgate listening on ${PORT}`))
