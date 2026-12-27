import { AppDeclarationSchema, type AppPluginEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { APP_ID, buildApp, PLUGIN_HOST_API } from '../app-source.js'

const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: PLUGIN_HOST_API,
  version: '1.0.0+abc',
}

describe('the Net tools app declaration', () => {
  it('declares nothing while the plugin bundle is not built', () => {
    expect(buildApp(null)).toEqual([])
  })
  it('is an rn-plugin valid for the app-source schema, open to anyone with the feature', () => {
    const [app] = buildApp(ENTRY)
    expect(app).toBeDefined()
    expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
    expect(app?.id).toBe(APP_ID)
    expect(app?.adminOnly).toBe(false)
    expect(app?.entry.kind).toBe('rn-plugin')
  })
  it('is built for host API 13 and names the build of the package', () => {
    const [app] = buildApp(ENTRY)
    expect(PLUGIN_HOST_API).toBe(13)
    expect(app?.entry).toEqual(ENTRY)
  })
})
