/**
 * planning#959 phase 3 step 2: `text-primary` -> `text-primary-text`.
 * `--color-primary` is the brand fill (about 3:1 as text on the light page);
 * `--color-primary-text` is the AA text variant (identical in dark).
 *
 * Usage: npx tsx scripts/codemods/text-primary-to-primary-text.ts [--write]
 * Rewrites only a `text-primary` CLASS TOKEN (optional variants before it,
 * optional /opacity after it). Never touches `text-primary-foreground` and
 * friends, CSS selectors (`.text-primary\/..`), or dist / node_modules.
 * Sites it cannot judge safely are listed under SKIPPED:
 *   - a token on a line that also carries a solid `bg-primary` (not /N):
 *     text on the brand fill is `text-primary-foreground`, a per-site choice.
 *   - a dynamic template (`text-primary${`) is not a token.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const write = process.argv.includes('--write')
const files = execSync(
  `git grep -lE "text-primary([^A-Za-z-]|$)" -- 'packages/*.ts' 'packages/*.tsx' ':!*/dist/*' ':!*/node_modules/*'`,
  { encoding: 'utf8', maxBuffer: 1 << 26 },
)
  .split('\n')
  .filter(Boolean)

// preceded by a quote, whitespace, backtick or a variant colon; not a CSS selector dot.
const TOKEN = /(^|[\s'"`:{(])(text-primary)(?=(\/\d+)?(?![\w-]|\$\{|\\))/g
const SOLID_FILL = /(^|[\s'"`:])bg-primary(?![\w/-])/

let changed = 0
let skipped = 0
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n')
  let dirty = false
  const out = lines.map((line, i) => {
    if (!TOKEN.test(line)) return line
    TOKEN.lastIndex = 0
    if (SOLID_FILL.test(line)) {
      console.log(`SKIPPED ${file}:${i + 1}  ${line.trim().slice(0, 120)}`)
      skipped++
      return line
    }
    const next = line.replace(TOKEN, (_m, pre: string) => `${pre}text-primary-text`)
    if (next !== line) {
      dirty = true
      changed += (line.match(TOKEN) ?? []).length
    }
    TOKEN.lastIndex = 0
    return next
  })
  if (dirty && write) writeFileSync(file, out.join('\n'))
}
console.log(`${write ? 'rewrote' : 'would rewrite'} ${changed} sites; skipped ${skipped}`)
