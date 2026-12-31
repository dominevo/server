/**
 * Every entry that offers `import` offers `module` too (D1074): a bundler takes the per-file build,
 * so two entries of one bundle share one copy of each module. Without it the flat `import` file is
 * carried beside the per-file barrel.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { esmEntries } from '../../build-entries'
import packageJson from '../../package.json'

/** Entries without a per-file build, and why. */
const WITHOUT_MODULE: Readonly<Record<string, string>> = {
  './catalogs': 'no runtime file is built for it, only its declarations; nothing imports it',
}

const ConditionsSchema = z.object({ import: z.string(), module: z.string().optional() })

const conditional = Object.entries(packageJson.exports).flatMap(([subpath, target]) => {
  const parsed = ConditionsSchema.safeParse(target)
  return parsed.success ? [{ subpath, ...parsed.data }] : []
})

describe('the exports of @dominevo/types', () => {
  it('give a bundler the per-file build of every entry, or say why not', () => {
    const missing = conditional.filter((e) => e.module === undefined).map((e) => e.subpath)
    expect(missing).toEqual(Object.keys(WITHOUT_MODULE))
  })

  it('point `module` at a file the per-file build writes', () => {
    const written = Object.keys(esmEntries).map((name) => `./dist/esm/${name}.mjs`)
    const pointed = conditional.flatMap((e) => (e.module === undefined ? [] : [e.module]))
    expect(pointed.filter((file) => !written.includes(file))).toEqual([])
  })
})
