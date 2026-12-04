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
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '..', 'rn-app', 'MediaPluginApp.tsx'),
      'utf8',
    )

    it('queries the tRPC router key (camelCase), never the kebab cap name', () => {
      // viewer-kit indexes the proxy client by this string: `media-library.listMovies` is "No procedure found".
      expect(source).not.toMatch(/useCapQuery\(\s*'media-library'/)
      expect(source).toMatch(/useCapQuery\(\s*MEDIA_LIBRARY_ROUTER,\s*'listMovies'/)
      expect(source).toMatch(/useCapQuery\(\s*MEDIA_LIBRARY_ROUTER,\s*'getItem'/)
      expect(source).toMatch(/MEDIA_LIBRARY_ROUTER = 'mediaLibrary'/)
    })

    it('shows a failure state when the list query errors, not the empty state', () => {
      expect(source).toMatch(/movies\.isError/)
      expect(source).toContain("t('media.loadFailed'")
    })
  })
})
