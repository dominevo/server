import { describe, expect, it } from 'vitest'
import { AppDeclarationSchema } from '@dominevo/types'
import { buildNotificationsApps } from '../../app-source.js'
import { sectionsFor } from '../nc-model.js'
import { translatorFor } from '../i18n/index.js'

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

  it('accepts the delivery open target', () => {
    const [app] = buildNotificationsApps('1.0.0+abc')
    expect(app?.acceptsTargets).toEqual(['delivery'])
  })

  it('declares host API 24 (the filter chips, the action sheet and the error state), so an older viewer shows "update the app"', () => {
    const [app] = buildNotificationsApps('1.0.0+abc')
    expect(app?.entry.kind === 'rn-plugin' ? app.entry.hostApi : null).toBe(24)
  })
})

describe('the Notifications sections', () => {
  it('are History, Groups, Rules, Settings, in that order, each with a bar icon', () => {
    const sections = sectionsFor('user')
    expect(sections.map((s) => s.id)).toEqual(['history', 'groups', 'rules', 'settings'])
    expect(sections.every((s) => s.icon.length > 0)).toBe(true)
    expect(sections.map((s) => translatorFor('en')(s.labelKey))).toEqual([
      'History',
      'Groups',
      'Rules',
      'Settings',
    ])
  })
})
