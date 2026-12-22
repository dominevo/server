/**
 * A compiled block and the wrapper's `BaseAddon` share ONE copy of the
 * process-wide state (planning#1413).
 *
 * The block bundles `@dominevo/types` from its per-module build; a private copy of
 * the instance switches or the debug interest would be an empty twin of the one
 * the wrapper reads. This runs the real thing: compile a block, write the real
 * wrapper beside it, and import both in a real Node process, the way a runner
 * does. The switch the BLOCK records must be the switch the ADDON side reads.
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { afterAll, describe, expect, it } from 'vitest'
import { renderBlockWrapper } from '../block-package.js'
import { type BlockTranspiler, compileBlock } from '../compile-block.js'

const real: BlockTranspiler = {
  build: async (options) => {
    const result = await esbuild.build({
      ...options,
      entryPoints: [...options.entryPoints],
      plugins: options.plugins.map((p) => ({ name: p.name, setup: (b) => p.setup(b) })),
    })
    return { errors: result.errors }
  },
}

/** Inside the package so Node's own lookup finds the workspace `@dominevo/types`. */
const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRATCH = path.resolve(HERE, '../../../../.core-block-shared-state-spec')

const BLOCK = `import { recordInstanceSwitch, getDebugInterest, declareLogChannel } from '@dominevo/types'
export default async function (ctx: unknown) {
  recordInstanceSwitch('probe-instance', false)
  Reflect.set(globalThis, '__blockInterest', getDebugInterest())
  Reflect.set(globalThis, '__blockChannel', declareLogChannel)
}
`

const PROBE = `
const { default: Addon } = await import('./dist/index.js')
const addon = new Addon()
Reflect.set(addon, '_ctx', { logger: { info() {} } })
await addon.onInitialize()
const side = await import('@dominevo/types/addon')
console.log(JSON.stringify({
  // unstated ids read ON; the block recorded this one OFF
  switchSeenByAddonSide: side.isInstanceOn('probe-instance'),
  sameInterest: side.getDebugInterest() === Reflect.get(globalThis, '__blockInterest'),
  sameDeclare: side.declareLogChannel === Reflect.get(globalThis, '__blockChannel'),
}))
`

async function runBlock(js: string): Promise<Record<string, unknown>> {
  await fs.rm(SCRATCH, { recursive: true, force: true })
  await fs.mkdir(path.join(SCRATCH, 'dist'), { recursive: true })
  await fs.writeFile(path.join(SCRATCH, 'package.json'), '{"type":"module"}')
  await fs.writeFile(path.join(SCRATCH, 'dist', 'block.js'), js)
  await fs.writeFile(path.join(SCRATCH, 'dist', 'index.js'), renderBlockWrapper('b1', 'probe'))
  await fs.writeFile(path.join(SCRATCH, 'probe.mjs'), PROBE)
  const run = spawnSync(process.execPath, [path.join(SCRATCH, 'probe.mjs')], { encoding: 'utf-8' })
  expect(run.stderr).toBe('')
  return JSON.parse(run.stdout)
}

afterAll(async () => {
  await fs.rm(SCRATCH, { recursive: true, force: true })
})

describe('a compiled block and the wrapper share one process state', () => {
  it('the switch the block records is the one the addon side reads', async () => {
    const compiled = await compileBlock(real, BLOCK)
    expect(compiled.ok).toBe(true)
    const seen = await runBlock(compiled.js ?? '')
    expect(seen).toEqual({
      switchSeenByAddonSide: false,
      sameInterest: true,
      sameDeclare: true,
    })
  })
})
