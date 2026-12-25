/**
 * planning#1504: how a raised row is delivered and shown.
 *
 * Disarm, one per gate:
 *  - drop the raised branch of `buildNotification` -> "arrive verbatim" fails (the row goes through
 *    the catalog and the template pass);
 *  - drop `raiseSuppressed` on the snooze branch -> "a snoozed raise" fails;
 *  - drop the `suppressed` check of `isReallySent` -> "the inbox skips" fails.
 */
import { DOMINEVO_APP_TARGET_KIND, type NotificationFace } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { categoryOf } from '../category-of.js'
import { NcDispatcher, type NcSendInput, type NcTargetRef } from '../dispatcher.js'
import { isReallySent } from '../inbox/inbox-writer.js'
import type { NcOutboxEntry } from '../outbox.js'
import { type NcOutboxRaise, type NcRaisedMediaState, raiseRowInput } from '../raise/raise-row.js'
import { outboxEntryToHistory } from '../rules-provider.js'
import { NcTextCatalog } from '../text-catalog.js'

const NOW = 1_800_000_000_000

function entryOf(raise: Partial<NcOutboxRaise> = {}, media = false): NcOutboxEntry {
  const input = raiseRowInput({
    raise: {
      addonId: 'agenda',
      occurrenceKey: 'visit:42',
      title: 'Check {{device}} before {{time}}',
      body: 'Literal {{rule}} and {{className}}',
      notAfter: NOW + 900_000,
      ...raise,
    },
    targetId: 'tgt-1',
    sourceName: 'Agenda',
    priority: 4,
    now: NOW,
    ...(media
      ? {
          artifacts: [
            { mediaType: 'image', artifactId: 'art-1', mime: 'image/jpeg', name: 'a.jpg' },
            { mediaType: 'image', artifactId: 'art-2', mime: 'image/jpeg', name: 'b.jpg' },
          ],
        }
      : {}),
  })
  return {
    id: 'addon:agenda:visit%3A42:tgt-1',
    ruleId: input.ruleId,
    targetId: input.targetId,
    deviceId: input.deviceId,
    recordKind: input.recordKind,
    recordId: input.recordId,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    payload: input.payload,
  }
}

function harness(
  opts: {
    snoozeId?: string
    target?: Partial<NcTargetRef>
    media?: Record<string, NcRaisedMediaState>
    face?: NotificationFace
  } = {},
) {
  const sends: NcSendInput[] = []
  const target: NcTargetRef = {
    id: 'tgt-1',
    addonId: 'notifiers',
    name: 'phone',
    kind: 'ntfy',
    enabled: true,
    ownerUserId: 'user-1',
    ...opts.target,
  }
  const dispatcher = new NcDispatcher({
    sleep: async () => {},
    logger: makeSilentLogger(),
    listTargets: async () => [target],
    send: async (input) => {
      sends.push(input)
      return { success: true }
    },
    getMediaForOwner: async () => {
      throw new Error('a raised row reads no event media')
    },
    getDeviceName: async () => 'Front door',
    now: () => NOW,
    snoozeGate: async () => opts.snoozeId ?? null,
    categoryOf: (entry) => categoryOf(entry, { ruleFor: () => null }),
    ...(opts.face !== undefined ? { raisedFace: async () => opts.face } : {}),
    ...(opts.media !== undefined
      ? { raisedMediaState: async (id: string) => opts.media?.[id] ?? 'unknown' }
      : {}),
  })
  return { dispatcher, sends }
}

describe('a raised row at delivery', () => {
  it('its title and body arrive verbatim: a placeholder is text', async () => {
    const h = harness()
    const result = await h.dispatcher.deliver(entryOf())
    expect(result.ok).toBe(true)
    expect(h.sends).toHaveLength(1)
    const sent = h.sends[0]!.notification
    expect(sent.title).toBe('Check {{device}} before {{time}}')
    expect(sent.body).toBe('Literal {{rule}} and {{className}}')
    expect(sent.priority).toBe(4)
  })

  it('carries the category it named, system when it named none, never alarm', async () => {
    const h = harness()
    await h.dispatcher.deliver(entryOf({ category: 'home' }))
    await h.dispatcher.deliver(entryOf())
    expect(h.sends.map((s) => s.notification.category)).toEqual(['home', 'system'])
  })

  it('opens the app screen it named, and taps nothing for it', async () => {
    const h = harness({ target: { kind: DOMINEVO_APP_TARGET_KIND } })
    await h.dispatcher.deliver(entryOf({ open: { app: 'calendar', target: 'event:ev-1' } }))
    const sent = h.sends[0]!.notification
    expect(sent.open).toEqual({ app: 'calendar', target: 'event:ev-1', icon: 'calendar-days' })
    expect(sent.clickUrl).toBeUndefined()
  })

  it('a web link is both the tap and the open target', async () => {
    const h = harness({ target: { kind: DOMINEVO_APP_TARGET_KIND } })
    await h.dispatcher.deliver(entryOf({ open: { url: 'https://hub.example.test/agenda/42' } }))
    const sent = h.sends[0]!.notification
    expect(sent.clickUrl).toBe('https://hub.example.test/agenda/42')
    expect(sent.open).toMatchObject({ url: 'https://hub.example.test/agenda/42' })
  })

  it('names its media by id, and leaves out a file that is gone', async () => {
    const h = harness({ media: { 'art-1': 'gone', 'art-2': 'present' } })
    await h.dispatcher.deliver(entryOf({}, true))
    expect(h.sends[0]!.notification.attachments?.map((a) => a.artifactId)).toEqual(['art-2'])
  })

  it('a media read that failed keeps the file', async () => {
    const h = harness({ media: {} })
    await h.dispatcher.deliver(entryOf({}, true))
    expect(h.sends[0]!.notification.attachments).toHaveLength(2)
  })

  const FACE: NotificationFace = { id: 'face-1', name: 'Agenda', glyph: 'bell', color: '#336699' }
  const OWN_APP = { kind: DOMINEVO_APP_TARGET_KIND, liveGrant: true }

  it('wears the face of its app on a phone it reaches directly', async () => {
    const h = harness({ face: FACE, target: OWN_APP })
    await h.dispatcher.deliver(entryOf())
    expect(h.sends[0]!.notification.face).toEqual(FACE)
  })

  it.each([
    ['a group, which puts its own on', { ...OWN_APP, memberIds: ['tgt-2'] }],
    ['a destination that is not the app', { kind: 'ntfy' }],
  ])('names no face to %s', async (_who, target) => {
    const h = harness({ face: FACE, target })
    await h.dispatcher.deliver(entryOf())
    expect(h.sends[0]!.notification).not.toHaveProperty('face')
  })

  it('is sent the same when its app has no face', async () => {
    const h = harness({ target: OWN_APP })
    expect((await h.dispatcher.deliver(entryOf())).ok).toBe(true)
    expect(h.sends[0]!.notification).not.toHaveProperty('face')
  })

  it('a snoozed raise sends nothing and is marked suppressed', async () => {
    const h = harness({ snoozeId: 'snooze-1' })
    expect(await h.dispatcher.deliver(entryOf())).toEqual({ ok: true, suppressed: 'snooze' })
    expect(h.sends).toHaveLength(0)
  })

  it('a muted target sends nothing and is marked suppressed', async () => {
    const h = harness({ target: { enabled: false } })
    expect(await h.dispatcher.deliver(entryOf())).toEqual({
      ok: true,
      suppressed: 'target-disabled',
    })
  })
})

describe('a raised row in history and the inbox', () => {
  const texts = new NcTextCatalog()

  it('a row that never left shows its frozen words and why', () => {
    const dead: NcOutboxEntry = { ...entryOf(), status: 'dead', lastError: 'too-late' }
    expect(outboxEntryToHistory(texts, dead)).toMatchObject({
      ruleName: 'Agenda',
      recordKind: 'system-event',
      delivery: 'system-event',
      status: 'dead',
      error: 'too-late',
      title: 'Check {{device}} before {{time}}',
      body: 'Literal {{rule}} and {{className}}',
    })
  })

  it('the inbox skips a suppressed row and history says it was suppressed', () => {
    const base = entryOf()
    const sent: NcOutboxEntry = { ...base, status: 'sent' }
    const silenced: NcOutboxEntry = {
      ...sent,
      payload: { ...sent.payload, suppressed: 'snooze' },
    }
    expect(isReallySent(sent)).toBe(true)
    expect(isReallySent(silenced)).toBe(false)
    expect(outboxEntryToHistory(texts, silenced).error).toBe('suppressed: snooze')
  })
})
