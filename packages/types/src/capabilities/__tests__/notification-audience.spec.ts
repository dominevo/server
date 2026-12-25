/**
 * planning#1589: who may be told about a subject is asked by the notification centre alone, and a
 * raise or an event names what it is about by a bounded list of ids.
 */
import { describe, expect, it } from 'vitest'
import { EventCategory } from '../../enums/event-category.js'
import {
  addonEventSubjectIds,
  ADDON_EVENT_MAX_SUBJECT_IDS,
  defineAddonEvents,
  emitAddonEvent,
} from '../../events/addon-event-kinds.js'
import type { SystemEvent } from '../../interfaces/event-bus.js'
import { z } from 'zod'
import {
  isNotificationAudienceCaller,
  NOTIFICATION_AUDIENCE_CALLER,
} from '../notification-audience.cap.js'
import {
  NOTIFICATION_RAISE_MAX_SUBJECT_IDS,
  NotificationRaiseInputSchema,
} from '../notification-send.cap.js'

const many = (count: number): string[] => Array.from({ length: count }, (_, at) => `id-${at}`)

describe('isNotificationAudienceCaller', () => {
  it('is true only for a call stamped by the notification centre', () => {
    expect(isNotificationAudienceCaller({ callerAddonId: NOTIFICATION_AUDIENCE_CALLER })).toBe(true)
    for (const input of [{ callerAddonId: 'words' }, { ids: ['a'] }, {}, null, undefined, 'x'])
      expect(isNotificationAudienceCaller(input)).toBe(false)
  })
})

describe('the subject of a raise', () => {
  const raise = (subject?: unknown) =>
    NotificationRaiseInputSchema.safeParse({
      occurrenceKey: 'k',
      recipients: [{ kind: 'user', userId: 'u' }],
      title: 't',
      body: 'b',
      ...(subject === undefined ? {} : { subject }),
    })

  it('is optional, and holds 1 to 50 ids', () => {
    expect(raise().success).toBe(true)
    expect(
      raise({ ids: many(NOTIFICATION_RAISE_MAX_SUBJECT_IDS) }).data?.subject?.ids,
    ).toHaveLength(50)
    for (const ids of [[], [''], many(NOTIFICATION_RAISE_MAX_SUBJECT_IDS + 1)])
      expect(raise({ ids }).success).toBe(false)
  })
})

describe('the subject of an addon event', () => {
  const events = defineAddonEvents({
    ready: {
      label: { key: 'x:ready', en: 'Ready' },
      group: 'addons',
      payload: z.object({ title: z.string() }),
    },
  })

  it('rides beside the payload, never in it', () => {
    const emitted: SystemEvent[] = []
    const bus = { emit: (event: SystemEvent) => void emitted.push(event) }
    emitAddonEvent(bus, events.ready, { title: 'T' }, { ids: ['a'] })
    emitAddonEvent(bus, events.ready, { title: 'T' })
    expect(emitted[0]).toMatchObject({
      category: EventCategory.AddonEvent,
      data: { payload: { title: 'T' }, subject: { ids: ['a'] } },
    })
    expect(emitted[1]?.data).not.toHaveProperty('subject')
  })

  it('reads as absent, as its ids, or as an empty list when it does not parse', () => {
    expect(addonEventSubjectIds({})).toBeUndefined()
    expect(addonEventSubjectIds({ subject: { ids: ['a', 'b'] } })).toEqual(['a', 'b'])
    for (const subject of [
      null,
      'a',
      { ids: [] },
      { ids: [7] },
      { ids: many(ADDON_EVENT_MAX_SUBJECT_IDS + 1) },
    ])
      expect(addonEventSubjectIds({ subject })).toEqual([])
  })
})
