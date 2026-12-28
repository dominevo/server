/**
 * `listTrackNotifications` (planning#1377): a track's notifications, derived from the notification
 * centre by `trackId`, through the fusion map.
 *
 * Disarm: drop `aliasesOf` from the `ids` -> the fusion case fails; return `[]` from the catch of
 * `getHistory` -> the unavailable case fails; map a null url to `available` -> the expired case fails.
 */
import type { NcHistoryEntry } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { listTrackNotifications, type TrackNotificationsDeps } from '../track-notifications.js'

function entry(over: Partial<NcHistoryEntry>): NcHistoryEntry {
  return {
    id: 'r1:t:tgt',
    ruleId: 'r1',
    ruleName: 'Person at gate',
    delivery: 'immediate',
    targetId: 'phone',
    deviceId: 7,
    recordKind: 'object-event',
    recordId: 'ev',
    trackId: 'piece-a',
    status: 'sent',
    attempts: 1,
    createdAt: 1_000,
    updatedAt: 2_000,
    subject: { className: 'person', zones: [], timestamp: 1_000 },
    ...over,
  }
}

function deps(over: {
  entries?: readonly NcHistoryEntry[]
  getHistoryError?: Error
  aliases?: readonly string[]
  aliasError?: Error
  trackHistory?: { historyFrom: number | null; truncated: boolean }
  urls?: Record<string, string | null>
  resolveError?: Error
}): { deps: TrackNotificationsDeps; asked: string[][] } {
  const asked: string[][] = []
  return {
    asked,
    deps: {
      api: () => ({
        getHistory: async ({ filter }) => {
          asked.push(filter.trackIds)
          if (over.getHistoryError) throw over.getHistoryError
          return {
            entries: over.entries ?? [],
            ...(over.trackHistory ? { trackHistory: over.trackHistory } : {}),
          }
        },
        resolveArtifactUrl: async ({ artifactId }) => {
          if (over.resolveError) throw over.resolveError
          return { url: over.urls?.[artifactId] ?? null }
        },
      }),
      aliasesOf: async () => {
        if (over.aliasError) throw over.aliasError
        return over.aliases ?? []
      },
      warn: () => undefined,
    },
  }
}

describe('listTrackNotifications', () => {
  it('asks for the final id and every piece fused into it, and answers the piece notification', async () => {
    const { deps: d, asked } = deps({ aliases: ['piece-a'], entries: [entry({})] })
    const out = await listTrackNotifications(d, { deviceId: 7, trackId: 'final' })
    expect(asked).toEqual([['final', 'piece-a']])
    expect(out).toMatchObject({
      outcome: 'ok',
      notifications: [{ ruleName: 'Person at gate', sentAt: 2_000, sourceTrackId: 'piece-a' }],
    })
  })

  it('groups the deliveries of one rule into one notification with its targets', async () => {
    const { deps: d } = deps({
      entries: [
        entry({ targetId: 'phone' }),
        entry({ targetId: 'chat', status: 'dead', error: 'down', updatedAt: 3_000 }),
      ],
    })
    const out = await listTrackNotifications(d, { deviceId: 7, trackId: 'piece-a' })
    if (out.outcome !== 'ok') throw new Error('expected ok')
    expect(out.notifications).toHaveLength(1)
    expect(out.notifications[0]?.targets).toEqual([
      { targetId: 'phone', status: 'sent' },
      { targetId: 'chat', status: 'dead', error: 'down' },
    ])
  })

  it('a delivery another rule replaced is not a notification of the track (planning#1481)', async () => {
    const { deps: d } = deps({
      entries: [
        entry({
          ruleId: 'r2',
          ruleName: 'Person',
          replacedBy: { ruleId: 'door', ruleName: 'Door' },
        }),
        entry({}),
      ],
    })
    const out = await listTrackNotifications(d, { deviceId: 7, trackId: 'piece-a' })
    if (out.outcome !== 'ok') throw new Error('expected ok')
    expect(out.notifications.map((n) => n.ruleName)).toEqual(['Person at gate'])
  })

  it('neither is one whose recipient stopped the camera; the other recipients stay (planning#1504)', async () => {
    const { deps: d } = deps({
      entries: [entry({ targetId: 'mine', stoppedByRecipient: true }), entry({ targetId: 'hers' })],
    })
    const out = await listTrackNotifications(d, { deviceId: 7, trackId: 'piece-a' })
    if (out.outcome !== 'ok') throw new Error('expected ok')
    expect(out.notifications.flatMap((n) => n.targets.map((t) => t.targetId))).toEqual(['hers'])
  })

  it('a notification centre that cannot answer is unavailable, not an empty list', async () => {
    const { deps: d } = deps({ getHistoryError: new Error('nc down') })
    expect(await listTrackNotifications(d, { deviceId: 7, trackId: 'x' })).toEqual({
      outcome: 'unavailable',
      reason: 'nc down',
    })
  })

  it('flags an image past its shelf as expired, per artifact, and keeps the live one', async () => {
    const { deps: d } = deps({
      entries: [entry({ artifactIds: ['live', 'old'] })],
      urls: { live: 'https://hub/a/live' },
    })
    const out = await listTrackNotifications(d, { deviceId: 7, trackId: 'piece-a' })
    if (out.outcome !== 'ok') throw new Error('expected ok')
    expect(out.notifications[0]?.artifacts).toEqual([
      { artifactId: 'live', state: 'available', url: 'https://hub/a/live' },
      { artifactId: 'old', state: 'expired', url: null },
    ])
  })

  it('an artifact whose resolve call failed is unknown, never expired', async () => {
    const { deps: d } = deps({
      entries: [entry({ artifactIds: ['a'] })],
      resolveError: new Error('boom'),
    })
    const out = await listTrackNotifications(d, { deviceId: 7, trackId: 'piece-a' })
    if (out.outcome !== 'ok') throw new Error('expected ok')
    expect(out.notifications[0]?.artifacts[0]).toMatchObject({ state: 'unknown' })
  })

  it('a fusion map that cannot be read is unavailable, not an answer for the asked id alone', async () => {
    const { deps: d, asked } = deps({
      aliasError: new Error('alias store down'),
      entries: [entry({})],
    })
    expect(await listTrackNotifications(d, { deviceId: 7, trackId: 'final' })).toEqual({
      outcome: 'unavailable',
      reason: 'alias-read-failed',
    })
    expect(asked).toEqual([])
  })

  it('carries how far back the history is held and whether the scan was cut', async () => {
    const { deps: d } = deps({ trackHistory: { historyFrom: 5_000, truncated: true } })
    expect(await listTrackNotifications(d, { deviceId: 7, trackId: 'x' })).toEqual({
      outcome: 'ok',
      notifications: [],
      historyFrom: 5_000,
      truncated: true,
    })
  })
})
