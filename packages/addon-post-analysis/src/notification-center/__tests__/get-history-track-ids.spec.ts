/**
 * `getHistory({ filter: { trackIds } })` (planning#1377): the rows of one camera about the asked
 * tracks, the other filters applied, `limit` applied AFTER filtering, and the retention horizon
 * reported. A call without `trackIds` is the unchanged path.
 *
 * Disarm: apply `slice(0, limit)` before the filters, or drop the `ruleId` test, or the
 * `deviceId` check -> the matching case fails.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import { NcOutbox, type NcOutboxEnqueueInput } from '../outbox.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const NOW = 10 * 24 * 3600_000
const WEEK = 7 * 24 * 3600_000

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.splice(0).map((c) => c.stop()))
})

function row(trackId: string, ruleId: string): NcOutboxEntryInput {
  return {
    ruleId,
    targetId: 'tgt',
    deviceId: 7,
    recordKind: 'object-event',
    recordId: `ev-${trackId}-${ruleId}`,
    trackId,
    payload: {
      ruleName: ruleId,
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: 7, className: 'person', zones: [], timestamp: 1_000 },
    },
  }
}
type NcOutboxEntryInput = NcOutboxEnqueueInput

async function providerOver(
  outboxMs: number | null,
  seed: (outbox: NcOutbox, tick: () => void) => Promise<void>,
) {
  const world = makeNcRecords()
  let t = 1_000
  const seeding = new NcOutbox({
    records: world.records,
    logger: makeSilentLogger(),
    deliver: async () => ({ ok: true }),
    now: () => t,
    maxAttempts: 1,
  })
  await seed(seeding, () => {
    t += 1_000
  })
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: async () => ({
      outboxMs,
      timelapseExportMs: null,
      artifactShelfMs: null,
      summaryMosaicMs: null,
    }),
    dispatcher: {
      listTargets: async () => [],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    now: () => NOW,
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: false })
  return center.buildProvider()
}

async function seedThree(outbox: NcOutbox, tick: () => void): Promise<void> {
  await outbox.enqueue([row('piece-a', 'r1')])
  tick()
  await outbox.enqueue([row('piece-a', 'r2')])
  tick()
  await outbox.enqueue([row('other', 'r1')])
}

describe('getHistory with trackIds', () => {
  it('needs a deviceId', async () => {
    const provider = await providerOver(WEEK, seedThree)
    await expect(
      provider.getHistory({
        caller: { userId: 'admin', isAdmin: true },
        filter: { trackIds: ['piece-a'], limit: 10 },
      }),
    ).rejects.toThrow('trackIds needs a deviceId')
  })

  it('answers the rows of the asked tracks only, with the retention horizon', async () => {
    const provider = await providerOver(WEEK, seedThree)
    const out = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, trackIds: ['piece-a'], limit: 10 },
    })
    expect(out.entries.map((e) => e.ruleId).sort()).toEqual(['r1', 'r2'])
    expect(out.trackHistory).toEqual({ historyFrom: NOW - WEEK, truncated: false })
  })

  it('a null retention window means nothing was pruned', async () => {
    const provider = await providerOver(null, seedThree)
    const out = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, trackIds: ['piece-a'], limit: 10 },
    })
    expect(out.trackHistory).toEqual({ historyFrom: null, truncated: false })
  })

  it('applies ruleId, since and until, and the limit after filtering', async () => {
    const provider = await providerOver(WEEK, seedThree)
    const byRule = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, trackIds: ['piece-a'], ruleId: 'r2', limit: 10 },
    })
    expect(byRule.entries.map((e) => e.ruleId)).toEqual(['r2'])
    const since = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, trackIds: ['piece-a'], since: 1_500, limit: 10 },
    })
    expect(since.entries.map((e) => e.ruleId)).toEqual(['r2'])
    const until = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, trackIds: ['piece-a'], until: 1_500, limit: 10 },
    })
    expect(until.entries.map((e) => e.ruleId)).toEqual(['r1'])
    // The newest row of the camera is `other`; a limit applied before the track filter would lose both.
    const limited = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, trackIds: ['piece-a'], limit: 1 },
    })
    expect(limited.entries).toHaveLength(1)
  })

  it('a call without trackIds is the unchanged path and carries no horizon', async () => {
    const provider = await providerOver(WEEK, seedThree)
    const out = await provider.getHistory({
      caller: { userId: 'admin', isAdmin: true },
      filter: { deviceId: 7, limit: 10 },
    })
    expect(out.entries).toHaveLength(3)
    expect(out.trackHistory).toBeUndefined()
  })
})
