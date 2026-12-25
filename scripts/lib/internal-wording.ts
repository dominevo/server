/**
 * What must not reach a reader outside this repository: a decision id, a planning ticket.
 *
 * Used on every method description (`generate-method-descriptions.ts`, which refuses to write one).
 * The hand-written texts, the public MCP's included, are `check-user-facing-decision-ids.ts`'s.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(import.meta.dirname ?? __dirname, '../..')
const DECISIONS_DIR = path.join(ROOT, 'docs/decisions')

/**
 * Product models spelled like a decision id whose number also has a record, per capability router
 * key. Only there does the name pass: a `D3` in any other description is the decision.
 */
export const MODEL_NAMES: Readonly<Record<string, readonly string[]>> = {
  petFeeder: ['D3', 'D4'],
}

const RECORD_FILE = /^adr-(\d+)(?:-.*)?\.md$/
const DECISION_ID = /\bD(\d+)\b/g
const RECORD_NAME = /\badr[- ]?\d+\b/gi
/** `planning#1582`, `Task #184`, `(#544)`. */
const TICKET = /\bplanning#\d*|(?<![\w&])#\d{2,4}\b/g

/** The numbers that have a record in `docs/decisions`. */
export function decisionNumbers(dir: string = DECISIONS_DIR): ReadonlySet<number> {
  const numbers = new Set(
    fs.readdirSync(dir).flatMap((file) => {
      const digits = RECORD_FILE.exec(file)?.[1]
      return digits === undefined ? [] : [Number(digits)]
    }),
  )
  // An empty set would let every id through.
  if (numbers.size === 0) throw new Error(`internal-wording: no decision record found in ${dir}`)
  return numbers
}

/**
 * One line per internal reference in `entries` (`[name, text]`), naming both and saying what to do.
 * For a method the name is its tRPC path, whose first part selects the {@link MODEL_NAMES}.
 */
export function internalWordingProblems(
  entries: readonly (readonly [string, string])[],
  decisions: ReadonlySet<number>,
): string[] {
  return entries.flatMap(([name, text]) => {
    const owner = name.split('.')[0] ?? name
    const models = new Set(MODEL_NAMES[owner] ?? [])
    const ids = [...text.matchAll(DECISION_ID)]
      .filter((m) => decisions.has(Number(m[1])) && !models.has(m[0]))
      .map((m) => m[0])
    const records = [...text.matchAll(RECORD_NAME)].map((m) => m[0])
    const tickets = [...text.matchAll(TICKET)].map((m) => m[0])
    return [
      ...[...new Set([...ids, ...records])].map(
        (id) =>
          `${name}: the text cites the decision ${id}. Say what it does instead; the id may stay in a code comment (for a method, a later paragraph). If ${id} is a product model, add it to MODEL_NAMES.${owner} in scripts/lib/internal-wording.ts.`,
      ),
      ...[...new Set(tickets)].map(
        (ticket) =>
          `${name}: the text cites the ticket ${ticket}. Say what it does instead; the ticket may stay in a code comment (for a method, a later paragraph).`,
      ),
    ]
  })
}
