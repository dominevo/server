import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * The built native bundle must stay evaluable on the host: only host modules are required, no
 * schema library is bundled, and no block-scoped declaration survives for Hermes.
 */
const here = dirname(fileURLToPath(import.meta.url))
const out = mkdtempSync(join(tmpdir(), 'ml-chrome-'))
afterAll(() => rmSync(out, { recursive: true, force: true }))
beforeAll(() => {
  const root = join(here, '..', '..', '..', '..')
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      join(root, 'scripts', 'build-rn-plugin.ts'),
      join(here, '..', 'rn-app', 'index.tsx'),
      out,
    ],
    { cwd: root, stdio: 'pipe' },
  )
}, 120_000)

describe('media plugin bundle', () => {
  const native = (): string => readFileSync(join(out, 'index.native.js'), 'utf8')

  it('requires only host modules', () => {
    const ids = [...native().matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1])
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) {
      expect(id).toMatch(
        /^(react|react-native|react-native-video|react-native-volume-manager|expo-image|expo-linear-gradient|expo-screen-orientation|dominevo-media-device|react-native-safe-area-context|@tanstack\/react-query|@react-navigation\/[a-z-]+|@react-native-async-storage\/async-storage|@dominevo\/viewer-kit)(\/.*)?$/,
      )
    }
  })

  it('does not need the device module to open: an app without it runs the rest', () => {
    const manifest: unknown = JSON.parse(readFileSync(join(out, 'build.json'), 'utf8'))
    expect(JSON.stringify(manifest)).not.toContain('dominevo-media-device')
    expect(native()).toContain('require("dominevo-media-device")')
  })

  it('bundles no zod and declares hostApi 13', () => {
    expect(native()).not.toMatch(/ZodError|ZodType/)
    expect(native()).toMatch(/hostApi\s*[:=]\s*13/)
  })

  it('has no let/const for Hermes', () => {
    expect(native()).not.toMatch(/(^|[^\w$.])(let|const)\s+[\w${[]/m)
  })
})
