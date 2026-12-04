import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildNotificationsApps } from '../../app-source.js'

describe('the Notifications app declaration', () => {
  it('declares nothing while the plugin bundle is not built', () => {
    expect(buildNotificationsApps(null)).toEqual([])
  })

  it('is an rn-plugin for every user, valid for the app-source schema', () => {
    const [app] = buildNotificationsApps('1.0.0+abc')
    expect(app).toBeDefined()
    expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
    expect(app?.adminOnly).toBe(false)
    expect(app?.entry.kind).toBe('rn-plugin')
  })
})
