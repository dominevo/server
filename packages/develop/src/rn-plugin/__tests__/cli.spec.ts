import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILD_RN_PLUGIN_USAGE, runBuildRnPlugin } from '../cli.js'

function sink(): { readonly lines: string[]; readonly write: (text: string) => void } {
  const lines: string[] = []
  return { lines, write: (text) => void lines.push(text) }
}

describe('runBuildRnPlugin', () => {
  it('prints the usage and exits 2 without both arguments', async () => {
    const err = sink()
    expect(await runBuildRnPlugin(['entry.tsx'], sink(), err)).toBe(2)
    expect(err.lines.join('')).toContain(BUILD_RN_PLUGIN_USAGE)
  })

  it('builds both bundles and reports each one', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rn-cli-'))
    try {
      const out = sink()
      const code = await runBuildRnPlugin(
        [join(__dirname, 'fixtures', 'entry.tsx'), outDir],
        out,
        sink(),
      )
      expect(code).toBe(0)
      expect(existsSync(join(outDir, 'index.native.js'))).toBe(true)
      expect(out.lines.join('')).toMatch(/index\.web\.js \d+ bytes/)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('exits 1 with the build error for a missing entry', async () => {
    const err = sink()
    expect(
      await runBuildRnPlugin([join(tmpdir(), 'no-such-entry.tsx'), tmpdir()], sink(), err),
    ).toBe(1)
    expect(err.lines.join('')).not.toBe('')
  })
})

describe('runBuildRnPlugin from a directory that is not the workspace', () => {
  it('finds its own babel plugin: the caller repo does not install it', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'rn-cli-cwd-'))
    const here = process.cwd()
    try {
      process.chdir(outDir)
      const code = await runBuildRnPlugin(
        [join(__dirname, 'fixtures', 'entry.tsx'), join(outDir, 'out')],
        sink(),
        sink(),
      )
      expect(code).toBe(0)
    } finally {
      process.chdir(here)
      rmSync(outDir, { recursive: true, force: true })
    }
  })
})
