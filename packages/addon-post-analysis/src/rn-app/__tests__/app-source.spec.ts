import { AppDeclarationSchema, type AppPluginEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildNotificationsApps, PLUGIN_HOST_API } from '../../app-source.js'
import { translatorFor } from '../i18n/index.js'
import { sectionsFor } from '../nc-model.js'

const ENTRY: AppPluginEntry = {
  kind: 'rn-plugin',
  native: 'dist/rn-app/index.native.js',
  web: 'dist/rn-app/index.web.js',
  hostApi: PLUGIN_HOST_API,
  version: '1.0.0+abc',
}

describe('the Notifications app declaration', () => {
  it('declares nothing while the plugin bundle is not built', () => {
    expect(buildNotificationsApps(null)).toEqual([])
  })

  it('is an rn-plugin for every user, valid for the app-source schema', () => {
    const [app] = buildNotificationsApps(ENTRY)
    expect(app).toBeDefined()
    expect(() => AppDeclarationSchema.parse(app)).not.toThrow()
    expect(app?.adminOnly).toBe(false)
    expect(app?.entry.kind).toBe('rn-plugin')
  })

  it('accepts the delivery open target', () => {
    const [app] = buildNotificationsApps(ENTRY)
    expect(app?.acceptsTargets).toEqual(['delivery'])
  })

  it('declares host API 24 (the filter chips, the action sheet and the error state), so an older viewer shows "update the app"', () => {
    const [app] = buildNotificationsApps(ENTRY)
    expect(app?.entry).toEqual(ENTRY)
    expect(PLUGIN_HOST_API).toBe(24)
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
