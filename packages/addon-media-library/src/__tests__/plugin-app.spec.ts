import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppEntrySchema } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../app-source.js'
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
  it('accepts the item landing target (planning#1441)', () => {
    expect(buildApp('1.2.3+abc').acceptsTargets).toEqual(['item'])
    expect(buildApp(null).acceptsTargets).toEqual(['item'])
  })

  it('the Media app is the rn-plugin entry (hostApi 13), offered to viewers, and no second media entry exists', () => {
    const app = buildApp('1.2.3+abc')
    expect(AppEntrySchema.safeParse(app.entry).success).toBe(true)
    expect(app.id).toBe('media')
    expect(app.adminOnly).toBe(false)
    expect(app.entry).toMatchObject({
      kind: 'rn-plugin',
      native: PLUGIN_NATIVE_ASSET,
      web: PLUGIN_WEB_ASSET,
      hostApi: 13,
      version: '1.2.3+abc',
    })
    expect(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'app-source.ts'), 'utf8'),
    ).not.toMatch(/media-plugin|buildPluginApp/)
  })

  it('sits between Viewer (order 10) and Admin (order 20) in the drawer, built or not', () => {
    for (const app of [buildApp('1.2.3+abc'), buildApp(null)]) {
      expect(app.order).toBeGreaterThan(10)
      expect(app.order).toBeLessThan(20)
    }
  })

  it('an unbuilt checkout keeps the Media app on the native route', () => {
    expect(buildApp(null)).toMatchObject({
      id: 'media',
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
      expect(rn('index.tsx')).toContain('hostApi = 13')
    })
  })
})
