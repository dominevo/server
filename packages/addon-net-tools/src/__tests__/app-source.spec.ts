import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { APP_ID, buildApp, PLUGIN_HOST_API } from '../app-source.js'

describe('the Net tools app declaration', () => {
  it('declares nothing while the plugin bundle is not built', () => {
    expect(buildApp(null)).toEqual([])
  })
  it('is an rn-plugin valid for the app-source schema, open to anyone with the feature', () => {
    const [app] = buildApp('1.0.0+abc')
    expect(app).toBeDefined()
    expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
    expect(app?.id).toBe(APP_ID)
    expect(app?.adminOnly).toBe(false)
    expect(app?.entry.kind).toBe('rn-plugin')
  })
  it('declares host API 13 and carries the build version as the cache key', () => {
    const [app] = buildApp('1.0.0+abc')
    expect(PLUGIN_HOST_API).toBe(13)
    expect(app?.entry.kind === 'rn-plugin' ? [app.entry.hostApi, app.entry.version] : null).toEqual(
      [13, '1.0.0+abc'],
    )
  })
})
