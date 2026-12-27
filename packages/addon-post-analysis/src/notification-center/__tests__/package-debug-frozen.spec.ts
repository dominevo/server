/**
 * What a parcel was judged with is frozen on the row of a target with `debugTools`, and on no other
 * (planning#1650). It is read from the stored event, so a replay after a restart has it too.
 */
import { NcRuleInputSchema, type ObjectEvent } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import type { NcOutboxPayload } from '../outbox.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const T0 = 1_790_000_000_000
const check = { package: true, confidence: 0.9, reason: 'a carton' }
const seen = { by: 'scene-difference', at: T0 - 15_000, nodeId: 'node-b' } as const

const event = (state: 'idle' | 'left'): ObjectEvent => ({
  id: 7,
  kind: 'object',
  deviceId: 101,
  timestamp: T0,
  trackId: 'entry-uuid',
  className: 'package',
  state,
  zones: ['porch'],
  confidence: 0.5,
  packageSeen: seen,
  packageLlmVerdict: check,
})

let center: NotificationCenter | undefined
afterEach(async () => {
  await center?.stop()
  center = undefined
})

async function rowsFor(phase: 'delivered' | 'picked-up') {
  const world = makeNcRecords()
  center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () =>
        ['flagged', 'plain'].map((id) => ({
          id,
          addonId: 'notifiers',
          name: id,
          kind: 'ntfy',
          enabled: true,
        })),
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => null,
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    now: () => T0,
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  await center.start({ evaluation: true })
  await center.buildProvider().createRule({
    rule: NcRuleInputSchema.parse({
      name: 'Parcels',
      delivery: 'package-event',
      targets: [{ targetId: 'flagged' }, { targetId: 'plain' }],
      targetOverrides: { flagged: { debugTools: true } },
      conditions: { packagePhase: 'both' },
    }),
    caller: { userId: 'u-admin', isAdmin: true },
  })
  center.onPackageEventPersisted(event(phase === 'delivered' ? 'idle' : 'left'), phase)
  const stored = () => [...(ncTable(world, 'outbox')?.values() ?? [])]
  await vi.waitFor(() => expect(stored()).toHaveLength(2))
  return new Map(
    stored().map((row) => {
      // Documented type boundary: the payload JSON round-trips as `unknown` through the fake store.
      const payload = row['payload'] as NcOutboxPayload
      return [String(row['targetId']), payload.subject]
    }),
  )
}

describe('the facts of a parcel on the outbox row', () => {
  it('a delivery carries them for the flagged target alone', async () => {
    const rows = await rowsFor('delivered')
    expect(rows.get('flagged')?.packageDebug).toEqual({ seen, check })
    expect(rows.get('plain')?.packageDebug).toBeUndefined()
    // The look its box is from is every delivery's: the picture is chosen on it.
    expect([...rows.values()].map((s) => s.packageSeenAt)).toEqual([T0 - 15_000, T0 - 15_000])
  })

  it('a pick-up carries none: nothing is asked about it', async () => {
    expect((await rowsFor('picked-up')).get('flagged')?.packageDebug).toBeUndefined()
  })
})
