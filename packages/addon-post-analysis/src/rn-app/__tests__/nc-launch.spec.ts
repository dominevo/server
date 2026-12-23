import { describe, expect, it } from 'vitest'
import {
  isEmptyLaunch,
  launchForSettingsPage,
  launchStateKey,
  NO_LAUNCH,
  parseLaunch,
} from '../nc-launch.js'
import {
  supportsActivity,
  supportsClipboard,
  supportsLaunchParams,
  supportsPhone,
  supportsRichText,
  supportsShareFile,
} from '../nc-kit-gate.js'

const user = { role: 'user', phone: true } as const
const admin = { role: 'admin', phone: true } as const

describe('parseLaunch — History pre-filtered to a rule (planning#1198)', () => {
  it('section=history&rule=<id> opens History filtered to the rule, not its editor', () => {
    expect(parseLaunch({ section: 'history', rule: 'r1' }, user)).toEqual({
      ...NO_LAUNCH,
      section: 'history',
      historyRule: 'r1',
    })
  })
  it('a blank rule is no filter', () => {
    expect(parseLaunch({ section: 'history', rule: ' ' }, user)).toEqual({
      ...NO_LAUNCH,
      section: 'history',
    })
  })
  it('a rule without section=history still opens its editor', () => {
    expect(parseLaunch({ rule: 'r1' }, user)).toMatchObject({ section: 'rules', historyRule: null })
  })
  it('its own state key, so the section the person left on does not override it', () => {
    const a = parseLaunch({ section: 'history', rule: 'r1' }, user)
    const b = parseLaunch({ section: 'history', rule: 'r2' }, user)
    expect(launchStateKey(a)).not.toBe(launchStateKey(b))
    expect(isEmptyLaunch(a)).toBe(false)
  })
})

describe('parseLaunch', () => {
  it('reads a section', () => {
    expect(parseLaunch({ section: 'history' }, user).section).toBe('history')
    expect(parseLaunch({ section: 'nonsense' }, user)).toEqual(NO_LAUNCH)
  })
  it('a settings page implies the Settings section', () => {
    const l = parseLaunch({ section: 'history', settingsPage: 'snooze' }, user)
    expect(l).toMatchObject({ section: 'settings', settingsPage: 'snooze' })
  })
  it('hides Alarm from a non-admin and the phone page from an old viewer', () => {
    expect(parseLaunch({ settingsPage: 'alarm' }, user)).toEqual(NO_LAUNCH)
    expect(parseLaunch({ settingsPage: 'alarm' }, admin).settingsPage).toBe('alarm')
    expect(parseLaunch({ settingsPage: 'phone' }, { role: 'user', phone: false })).toEqual(
      NO_LAUNCH,
    )
  })
  it('opens a rule in its family, defaulting to an event rule', () => {
    expect(parseLaunch({ rule: 'r1' }, user)).toMatchObject({
      section: 'rules',
      rule: { family: 'event', ruleId: 'r1' },
    })
    expect(parseLaunch({ rule: 'r1', ruleFamily: 'summary' }, user).rule?.family).toBe('summary')
    expect(parseLaunch({ rule: 'r1', ruleFamily: 'bogus' }, user).rule?.family).toBe('event')
  })
  it('opens a rule history only for an admin', () => {
    expect(parseLaunch({ ruleHistory: 'r1' }, user).ruleHistory).toBeNull()
    expect(parseLaunch({ ruleHistory: 'r1' }, admin)).toMatchObject({
      section: 'rules',
      ruleHistory: 'r1',
    })
  })
  it('an empty query is no launch', () => {
    expect(isEmptyLaunch(parseLaunch({}, user))).toBe(true)
    expect(isEmptyLaunch(parseLaunch({ rule: ' ' }, user))).toBe(true)
  })
})

describe('kit gate', () => {
  it('detects the phone hooks and the launch hook by presence', () => {
    expect(supportsPhone({ useKitPushStatus: () => 1, useKitSendTestPush: () => 1 })).toBe(true)
    expect(supportsPhone({ useKitPushStatus: () => 1 })).toBe(false)
    expect(supportsLaunchParams({})).toBe(false)
    expect(supportsLaunchParams({ useKitLaunchParams: () => ({}) })).toBe(true)
  })

  it('offers the Activity timeline only when the timeline, the viewer and the download are all there', () => {
    const memo = { $$typeof: Symbol.for('react.memo'), type: () => null }
    // The real host exports `MediaViewer` as a memo component: an object, not a function.
    for (const viewer of [() => 1, memo]) {
      const all = { Timeline: () => 1, MediaViewer: viewer, useMediaDownload: () => 1 }
      expect(supportsActivity(all)).toBe(true)
    }
    const all = { Timeline: () => 1, MediaViewer: memo, useMediaDownload: () => 1 }
    expect(supportsActivity({ ...all, Timeline: undefined })).toBe(false)
    expect(supportsActivity({ ...all, MediaViewer: {} })).toBe(false)
    expect(supportsActivity({ ...all, useMediaDownload: memo })).toBe(false)
    expect(supportsActivity({ Timeline: () => 1 })).toBe(false)
    expect(supportsActivity({})).toBe(false)
  })
})

describe('kit gate: optional text and hand-over exports', () => {
  it('detects each by presence', () => {
    const memo = { $$typeof: Symbol.for('react.memo'), type: () => null }
    expect(supportsRichText({ KitRichText: () => 1 })).toBe(true)
    expect(supportsRichText({ KitRichText: memo })).toBe(true)
    expect(supportsRichText({ KitRichText: {} })).toBe(false)
    expect(supportsRichText({})).toBe(false)
    expect(supportsClipboard({ useKitClipboard: () => ({}) })).toBe(true)
    expect(supportsClipboard({ useKitClipboard: memo })).toBe(false)
    expect(supportsClipboard({})).toBe(false)
    expect(supportsShareFile({ useKitShareFile: () => ({}) })).toBe(true)
    expect(supportsShareFile({ useKitShareFile: undefined })).toBe(false)
    expect(supportsShareFile({})).toBe(false)
  })
})

describe('launchStateKey', () => {
  it('keeps the plain key without a launch and separates a launch from it', () => {
    expect(launchStateKey(NO_LAUNCH)).toBe('notifications')
    const a = launchStateKey(parseLaunch({ section: 'rules' }, user))
    const b = launchStateKey(parseLaunch({ section: 'history' }, user))
    expect(a).not.toBe('notifications')
    expect(a).not.toBe(b)
  })
})

describe('launchForSettingsPage', () => {
  it('lands on the Settings section with that page and nothing else named', () => {
    expect(launchForSettingsPage('alarm')).toEqual({
      section: 'settings',
      settingsPage: 'alarm',
      rule: null,
      ruleHistory: null,
      historyRule: null,
      delivery: null,
    })
  })

  it('is a place of its own, so the section the person left the app on cannot override it', () => {
    expect(launchStateKey(launchForSettingsPage('alarm'))).not.toBe(launchStateKey(NO_LAUNCH))
    expect(launchStateKey(launchForSettingsPage('alarm'))).not.toBe(
      launchStateKey(launchForSettingsPage('phone')),
    )
  })

  it('round-trips through the query parser an admin gets', () => {
    expect(parseLaunch({ settingsPage: 'alarm' }, { role: 'admin', phone: true })).toEqual(
      launchForSettingsPage('alarm'),
    )
  })
})

describe('parseLaunch — a delivery open target (planning#1426, #1441)', () => {
  it('target=delivery:<ref> opens the History at that entry', () => {
    expect(parseLaunch({ target: 'delivery:dlv_abc' }, user)).toEqual({
      ...NO_LAUNCH,
      section: 'history',
      delivery: 'dlv_abc',
    })
  })

  it('ignores a target that is not a delivery, and a delivery with no reference', () => {
    expect(parseLaunch({ target: 'camera:4' }, user)).toEqual(NO_LAUNCH)
    expect(parseLaunch({ target: 'delivery:' }, user)).toEqual(NO_LAUNCH)
  })

  it('is a place of its own, so the section the person left the app on cannot override it', () => {
    const a = parseLaunch({ target: 'delivery:dlv_a' }, user)
    expect(launchStateKey(a)).not.toBe(launchStateKey(NO_LAUNCH))
    expect(launchStateKey(a)).not.toBe(
      launchStateKey(parseLaunch({ target: 'delivery:dlv_b' }, user)),
    )
  })

  it('keeps the all-deliveries page for an admin', () => {
    expect(parseLaunch({ settingsPage: 'deliveries' }, user).settingsPage).toBeNull()
    expect(parseLaunch({ settingsPage: 'deliveries' }, admin).settingsPage).toBe('deliveries')
  })
})
