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

  it('declares host API 4, so an older viewer shows "update the app"', () => {
    const [app] = buildNotificationsApps('1.0.0+abc')
    expect(app?.entry.kind === 'rn-plugin' ? app.entry.hostApi : null).toBe(4)
  })
})

describe('the Notifications sections', () => {
  it('are Rules, Targets, Snooze, History, in that order, each with a bar icon', () => {
    const sections = sectionsFor('user')
    expect(sections.map((s) => s.id)).toEqual(['rules', 'targets', 'snooze', 'history'])
    expect(sections.every((s) => s.icon.length > 0)).toBe(true)
    expect(sections.map((s) => translatorFor('en')(s.labelKey))).toEqual([
      'Rules',
      'Targets',
      'Snooze',
      'History',
    ])
  })
})
