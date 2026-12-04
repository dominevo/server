import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rolldown } from 'rolldown'
import { describe, expect, it } from 'vitest'
import { ADDON_TREESHAKE } from '../../tools/build/treeshake.js'

async function bundle(treeshake: object): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'treeshake-'))
  writeFileSync(
    join(dir, 'lib.mjs'),
    [
      'const mk = (n) => ({ n })',
      'export const Kind = { Cover: 1 }',
      'export const Used = /* @__PURE__ */ mk(1)',
      'export const BigSchema = /* @__PURE__ */ mk(99)',
      // an unused initializer whose argument is a property read, naming another schema
      'export const Unused = /* @__PURE__ */ mk([Kind.Cover, BigSchema.n])',
    ].join('\n'),
  )
  writeFileSync(join(dir, 'main.mjs'), "import { Used } from './lib.mjs'\nconsole.log(Used)\n")
  const b = await rolldown({ input: join(dir, 'main.mjs'), treeshake })
  return (await b.generate({ format: 'esm' })).output[0].code
}

describe('addon tree-shaking options', () => {
  it('drops an unused initializer whose argument reads a property, and what it names', async () => {
    const code = await bundle(ADDON_TREESHAKE)
    expect(code).not.toContain('BigSchema')
    expect(code).not.toContain('Cover')
  })

  it('the default keeps them (why the option exists)', async () => {
    const code = await bundle(true)
    expect(code).toContain('Cover')
  })
})
