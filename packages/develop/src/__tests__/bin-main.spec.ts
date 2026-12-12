import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEVELOP_BIN_USAGE, runDevelopBin } from '../bin-main.js'

function sink(): { readonly lines: string[]; readonly write: (text: string) => void } {
  const lines: string[] = []
  return { lines, write: (text) => void lines.push(text) }
}

describe('runDevelopBin', () => {
  it('prints the usage and exits 2 for no command or an unknown one', async () => {
    for (const args of [[], ['frobnicate']]) {
      const err = sink()
      expect(await runDevelopBin(args, sink(), err)).toBe(2)
      expect(err.lines.join('')).toContain(DEVELOP_BIN_USAGE)
    }
  })

  it('hands build-rn-plugin to the build: its own usage answers a missing argument', async () => {
    const err = sink()
    expect(await runDevelopBin(['build-rn-plugin', 'entry.tsx'], sink(), err)).toBe(2)
    expect(err.lines.join('')).toContain('usage: build-rn-plugin <entry> <outDir>')
  })

  it('builds the bundles through the command', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'dev-bin-'))
    try {
      const out = sink()
      const code = await runDevelopBin(
        [
          'build-rn-plugin',
          join(__dirname, '..', 'rn-plugin', '__tests__', 'fixtures', 'entry.tsx'),
          outDir,
        ],
        out,
        sink(),
      )
      expect(code).toBe(0)
      expect(existsSync(join(outDir, 'index.native.js'))).toBe(true)
    } finally {
      rmSync(outDir, { recursive: true, force: true })
    }
  })
})
