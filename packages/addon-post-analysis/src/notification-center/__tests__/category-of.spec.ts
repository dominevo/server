/**
 * The category of a notification is judged on the EVENT, never on the rule kind (planning#1042).
 */
import type { NcSystemEventKind, NotificationCategory } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { categoryOf, type NcCategoryContext } from '../category-of.js'
import type { NcOutboxEntry } from '../outbox.js'

type Payload = NcOutboxEntry['payload']
type Subject = Payload['subject']

function entry(
  over: { delivery?: Payload['delivery']; subject?: Partial<Subject> } = {},
): NcOutboxEntry {
  return {
    id: 'rule-1:trk-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 101,
    recordKind: 'object-event',
    recordId: 'ev-1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 100,
    updatedAt: 100,
    payload: {
      ruleName: 'r',
      delivery: over.delivery ?? 'immediate',
      priority: 3,
      media: 'best',
      params: {},
      subject: {
        deviceId: 101,
        className: 'person',
        zones: [],
        timestamp: 1,
        ...over.subject,
      },
    },
  }
}

function system(
  kind: NcSystemEventKind,
  extra: { deviceId?: number; addonEventKind?: string } = {},
): NcOutboxEntry {
  return entry({
    delivery: 'system-event',
    subject: {
      className: '',
      systemEvent: {
        kind,
        subject: 's',
        data: {},
        ...(extra.deviceId !== undefined ? { deviceId: extra.deviceId } : {}),
        ...(extra.addonEventKind !== undefined ? { addonEventKind: extra.addonEventKind } : {}),
      },
    },
  })
}

const NO_RULE: NcCategoryContext = { ruleFor: () => null }

function of(e: NcOutboxEntry, ctx: NcCategoryContext = NO_RULE): NotificationCategory {
  return categoryOf(e, ctx)
}

describe('categoryOf', () => {
  it('a detection is detections', () => {
    expect(of(entry())).toBe('detections')
  })

  it('a door, a sensor, a doorbell and a low battery are home when they name a device', () => {
    expect(of(entry({ delivery: 'device-event' }))).toBe('home')
    expect(of(system('device-battery-low', { deviceId: 7 }))).toBe('home')
    expect(of(system('device-consumable-low', { deviceId: 7 }))).toBe('home')
    expect(of(system('device-command', { deviceId: 7 }))).toBe('home')
    expect(of(system('climate-window-open', { deviceId: 7 }))).toBe('home')
  })

  it('a device event with no device is system', () => {
    expect(of(system('device-battery-low'))).toBe('system')
  })

  it('health and infrastructure are system', () => {
    expect(of(system('node-offline'))).toBe('system')
    expect(of(system('addon-crash-loop'))).toBe('system')
    expect(of(system('server-update-available'))).toBe('system')
    expect(of(system('device-offline', { deviceId: 7 }))).toBe('system')
    expect(of(system('recording-stalled', { deviceId: 7 }))).toBe('system')
    expect(of(system('backup-completed'))).toBe('system')
  })

  it('a panel transition is an alarm, whatever the rule says', () => {
    expect(of(system('alarm-armed'))).toBe('alarm')
    expect(of(system('alarm-triggered', { deviceId: 9 }))).toBe('alarm')
  })

  it('a rule snooze-exempt as an alarm makes its detections an alarm', () => {
    const ctx: NcCategoryContext = {
      ruleFor: () => ({ conditions: { systemEvent: { kinds: ['alarm-triggered'] } } }),
    }
    expect(of(entry(), ctx)).toBe('alarm')
  })

  it('a rule that is NOT exempt stays detections', () => {
    const ctx: NcCategoryContext = { ruleFor: () => ({ conditions: {} }) }
    expect(of(entry(), ctx)).toBe('detections')
  })

  it('a timelapse, an AI summary and an export are detections: media is folded in', () => {
    expect(of(entry({ delivery: 'timelapse' }))).toBe('detections')
    expect(of(entry({ delivery: 'ai-summary' }))).toBe('detections')
    expect(of(system('export-completed'))).toBe('detections')
  })

  it('an addon event is system unless its declaration names a category', () => {
    const ctx: NcCategoryContext = {
      ruleFor: () => null,
      addonEventCategory: (id) => (id === 'media-library/ready' ? 'media' : undefined),
    }
    expect(of(system('addon-event', { addonEventKind: 'media-library/ready' }), ctx)).toBe('media')
    expect(of(system('addon-event', { addonEventKind: 'other/thing' }), ctx)).toBe('system')
    expect(of(system('addon-event'), ctx)).toBe('system')
  })
})
