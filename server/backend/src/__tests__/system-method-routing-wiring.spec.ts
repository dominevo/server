/**
 * Every routing entry that knows which methods go through the wrapper also has
 * to know which are `systemMethod()`s (planning#1773): an entry wired with one
 * predicate and not the other sends a system method to the device-native child.
 * A source scan, because the constructions live inside the hub's and the agent's
 * boot, which no unit spec runs.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SOURCES = ['../core/moleculer/moleculer.service.ts', '../agent/main.ts']

/** The object literal around `at`: back to its opening brace, on to its closing one. */
function literalAround(source: string, at: number): string {
  let depth = 0
  let start = at
  for (; start > 0; start--) {
    if (source[start] === '}') depth++
    else if (source[start] === '{') {
      if (depth === 0) break
      depth--
    }
  }
  depth = 0
  let end = start
  for (; end < source.length; end++) {
    if (source[end] === '{') depth++
    else if (source[end] === '}') {
      depth--
      if (depth === 0) break
    }
  }
  return source.slice(start, end + 1)
}

describe('systemMethod routing is wired wherever wrapper routing is', () => {
  it.each(SOURCES)('%s', (file) => {
    const source = readFileSync(join(__dirname, file), 'utf8')
    const literals = [...source.matchAll(/\bisViaWrapperMethod:/g)].map((match) =>
      literalAround(source, match.index),
    )
    expect(literals.length).toBeGreaterThanOrEqual(2)
    for (const literal of literals) expect(literal).toMatch(/\bisSystemOnlyMethod:/)
  })
})
