/**
 * What travels in the skill Lambda's zip. `npm run build:lambda` zips an
 * explicit file list derived from the `lambda-template` folder; a file the
 * handler reaches by `require('./…')` that the list misses is a Lambda that
 * fails on first request.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { lambdaBundleFiles } from '../../scripts/build-lambda-zip.mjs'

const DIR = fileURLToPath(new URL('../../lambda-template/', import.meta.url))
const LOCAL_REQUIRE = /require\('\.\/([\w.-]+)'\)/g

/** Every file reachable from `entry` through `require('./…')`, entry included. */
function reachableFrom(entry: string): ReadonlySet<string> {
  const seen = new Set<string>()
  const queue = [entry]
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    if (seen.has(name)) continue
    seen.add(name)
    if (!name.endsWith('.js')) continue
    for (const m of readFileSync(join(DIR, name), 'utf8').matchAll(LOCAL_REQUIRE)) {
      if (m[1] !== undefined) queue.push(m[1])
    }
  }
  return seen
}

describe('the Lambda bundle', () => {
  it('lists every file reachable by require from index.js', () => {
    const listed = lambdaBundleFiles(DIR)
    const reachable = reachableFrom('index.js')
    expect([...reachable].filter((f) => !listed.includes(f))).toEqual([])
    expect(reachable.has('authorize-page.en.json')).toBe(true)
    expect(reachable.has('authorize-page.it.json')).toBe(true)
  })

  it('does not ship documentation or icons as code', () => {
    expect(lambdaBundleFiles(DIR).every((f) => f.endsWith('.js') || f.endsWith('.json'))).toBe(true)
  })
})
