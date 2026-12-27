import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppEntrySchema, type AppPluginEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildApp, PLUGIN_HOST_API } from '../app-source.js'

const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: PLUGIN_HOST_API,
  version: '1.0.0+abc',
}

describe('media plugin app', () => {
  it('the Media app is the rn-plugin entry (hostApi 13), offered to viewers, and no second media entry exists', () => {
    const app = buildApp(ENTRY)
    expect(AppEntrySchema.safeParse(app.entry).success).toBe(true)
    expect(app.id).toBe('media')
    expect(app.adminOnly).toBe(false)
    expect(app.entry).toEqual(ENTRY)
    expect(PLUGIN_HOST_API).toBe(13)
    expect(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'app-source.ts'), 'utf8'),
    ).not.toMatch(/media-plugin|buildPluginApp/)
  })

  it('sits between Viewer (order 10) and Admin (order 20) in the drawer, built or not', () => {
    for (const app of [buildApp(ENTRY), buildApp(null)]) {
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
