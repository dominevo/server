import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppEntrySchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp, buildPluginApp } from '../app-source.js'
import {
  PLUGIN_NATIVE_ASSET,
  PLUGIN_WEB_ASSET,
  readPluginVersion,
} from '../rn-app/plugin-version.js'

const dirs: string[] = []
function packageWith(bundle: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'ml-plugin-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }))
  if (bundle !== null) {
    mkdirSync(join(dir, 'dist', 'rn-app'), { recursive: true })
    writeFileSync(join(dir, PLUGIN_NATIVE_ASSET), bundle)
    writeFileSync(join(dir, PLUGIN_WEB_ASSET), bundle)
  }
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('media plugin app', () => {
  it('is an rn-plugin app offered to viewers, next to the unchanged native Media app', () => {
    const app = buildPluginApp('1.2.3+abc')
    expect(AppEntrySchema.safeParse(app.entry).success).toBe(true)
    expect(app.id).toBe('media-plugin')
    expect(app.adminOnly).toBe(false)
    expect(app.entry).toMatchObject({ kind: 'rn-plugin', hostApi: 1, version: '1.2.3+abc' })
    expect(buildApp()).toMatchObject({
      id: 'media',
      adminOnly: false,
      entry: { kind: 'native', route: '/media' },
    })
  })

  it('versions the bundle by package version and content hash', () => {
    const a = readPluginVersion(packageWith('A'))
    const b = readPluginVersion(packageWith('B'))
    expect(a).toMatch(/^1\.2\.3\+[0-9a-f]{12}$/)
    expect(a).not.toBe(b)
  })

  it('declares no plugin while the bundle is not built', () => {
    expect(readPluginVersion(packageWith(null))).toBeNull()
  })

  describe('plugin source', () => {
    const rn = (file: string): string =>
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'rn-app', file), 'utf8')

    it('reads the tRPC router key (camelCase), never the kebab cap name', () => {
      // viewer-kit indexes the proxy client by this string: `media-library.listMovies` is "No procedure found".
      expect(rn('use-media.ts')).toMatch(/'mediaLibrary'/)
      expect(rn('use-media.ts')).not.toMatch(/['"]media-library['"]/)
    })

    it('is the real root: a native stack that yields Back at its root', () => {
      const root = rn('MediaPluginApp.tsx')
      expect(root).toContain('createNativeStackNavigator')
      expect(root).toMatch(/useHostBack\(\(\) => popStack\(navRef\.current\)\)/)
      expect(rn('index.tsx')).toContain('hostApi = 2')
    })
  })
})
