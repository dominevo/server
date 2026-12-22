/**
 * Compiling a block before it is stored.
 *
 * Two things matter here. The editor and the store reach the SAME verdict, and
 * the verdict is an answer the author can act on rather than a throw a log
 * swallows. And since planning#1413 the compiled output never loads the eager
 * `@dominevo/types` barrel in the block's own process: every spec that reads the
 * output runs the REAL bundler against the REAL per-module types build.
 */
import * as esbuild from 'esbuild'
import { describe, expect, it } from 'vitest'
import {
  type BlockBundleOptions,
  type BlockTranspiler,
  compileBlock,
  importsEagerTypesBarrel,
} from '../compile-block.js'

/** esbuild itself, behind the narrow surface the compile asks for. */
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

/** The OLD behaviour, for the disarm: every bare import stays bare, the root included. */
const unbundledRoot: BlockTranspiler = {
  build: (options: BlockBundleOptions) =>
    real.build({
      ...options,
      plugins: [
        {
          name: 'keep-bare',
          setup: (build) =>
            build.onResolve({ filter: /.*/ }, (args) =>
              args.kind === 'entry-point' || args.path.startsWith('.')
                ? undefined
                : { path: args.path, external: true },
            ),
        },
      ],
    }),
}

const ROOT_BLOCK = `import { DeviceType } from '@dominevo/types'
export default async function () {
  return DeviceType
}
`

describe('compileBlock', () => {
  it('emits JavaScript for source that compiles', async () => {
    const res = await compileBlock(real, 'export default async function (ctx: unknown) {}')
    expect(res.ok).toBe(true)
    expect(res.js).toMatch(/export\s*\{[^}]*as default/)
    expect(res.js).not.toContain(': unknown')
  })

  it('returns the failure as an ANSWER with the position, never a throw', async () => {
    // A thrown error here becomes a 500 with the useful part buried; the author
    // needs to read the message and find the cursor, in the editor, now.
    const res = await compileBlock(real, 'const a = 1\nconst b = 2\nconst x = = 3\n')
    expect(res.ok).toBe(false)
    expect(res.error).toBeTruthy()
    expect(res.line).toBe(3)
    expect(res.column).toBeGreaterThan(0)
  })

  it('refuses empty source — a bundler accepts it, a runner cannot start it', async () => {
    const res = await compileBlock(real, '   \n  ')
    expect(res.ok).toBe(false)
    expect(res.error).toContain('empty')
  })

  it('survives a bundler that throws something shapeless', async () => {
    const hostile: BlockTranspiler = {
      build: async () => {
        throw 'not an error object'
      },
    }
    const res = await compileBlock(hostile, 'export default 1')
    expect(res.ok).toBe(false)
    expect(res.error).toContain('not an error object')
  })

  it('inlines the types root, so the output has no bare @dominevo/types import', async () => {
    const res = await compileBlock(real, ROOT_BLOCK)
    expect(res.ok).toBe(true)
    expect(importsEagerTypesBarrel(res.js ?? '')).toBe(false)
    expect(res.js).not.toMatch(/from\s*["']@dominevo\/types["']/)
    // The symbol the block uses came along; the 6 MB barrel did not.
    expect(res.js).toContain('DeviceType')
    expect((res.js ?? '').length).toBeLessThan(3_000_000)
  })

  it('REFUSES an output that would load the barrel (the old behaviour, disarmed)', async () => {
    // Without the bundle plugin the root import stays bare: exactly what loaded
    // ~350 MB in every block's process. The guard must say no.
    const res = await compileBlock(unbundledRoot, ROOT_BLOCK)
    expect(res.ok).toBe(false)
    expect(res.error).toContain('barrel')
  })

  it('also refuses the barrel arriving through a dynamic import', async () => {
    const dynamic: BlockTranspiler = {
      build: async (options) => {
        const fs = await import('node:fs/promises')
        await fs.writeFile(
          options.outfile,
          `export default async () => import('@dominevo/types')\n`,
        )
        return { errors: [] }
      },
    }
    const res = await compileBlock(dynamic, 'export default 1')
    expect(res.ok).toBe(false)
  })

  it('keeps every other bare import a run-time import, as before', async () => {
    const res = await compileBlock(
      real,
      `import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { basename } from 'path'
import { x } from '@dominevo/types/addon'
import pkg from 'some-npm-package'
export default () => [z, readFileSync, basename, x, pkg]
`,
    )
    expect(res.ok).toBe(true)
    for (const spec of ['zod', 'node:fs', 'path', '@dominevo/types/addon', 'some-npm-package']) {
      expect(res.js).toContain(`from "${spec}"`)
    }
  })

  it('keeps the barrel out when a block reaches it through a relative file', async () => {
    const res = await compileBlock(real, {
      files: {
        'main.ts': `import { n } from './lib.ts'\nexport default () => n`,
        'lib.ts': `import { DeviceType } from '@dominevo/types'\nexport const n = DeviceType`,
      },
      entry: 'main.ts',
    })
    expect(res.ok).toBe(true)
    expect(importsEagerTypesBarrel(res.js ?? '')).toBe(false)
  })

  it('does not inline a private copy of the process-wide state modules', async () => {
    const res = await compileBlock(
      real,
      `import { isInstanceOn, getDebugInterest, declareLogChannel } from '@dominevo/types'
export default () => [isInstanceOn, getDebugInterest, declareLogChannel]
`,
    )
    expect(res.ok).toBe(true)
    // Re-exported from the shared chunk, not defined here: no module-level map of
    // switches, no `interestInstance` slot in the bundle.
    expect(res.js).toContain('@dominevo/types/addon')
    expect(res.js).not.toContain('HYDRATING')
    expect(res.js).not.toContain('interestInstance')
  })

  it('remembers a successful compile by content, and never a failure', async () => {
    let builds = 0
    const counting: BlockTranspiler = {
      build: async (options) => {
        builds += 1
        return real.build(options)
      },
    }
    const source = 'export default async function () {}'
    await compileBlock(counting, source)
    await compileBlock(counting, source)
    expect(builds).toBe(1)
    await compileBlock(counting, `${source}\n// edited`)
    expect(builds).toBe(2)
    await compileBlock(counting, 'const x = = 1')
    await compileBlock(counting, 'const x = = 1')
    expect(builds).toBe(4)
  })
})
