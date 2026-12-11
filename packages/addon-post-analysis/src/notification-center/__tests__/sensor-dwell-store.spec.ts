import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { SensorDwellStore } from '../sensor-dwell-store.js'
import type { DwellEpisode } from '../sensor-dwell-watcher.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const episode = (over: Partial<DwellEpisode> = {}): DwellEpisode => ({
  ruleId: 'r1',
  sensorId: 41,
  kind: 'contact',
  since: 1_000,
  firedCount: 0,
  lastFiredAt: 0,
  gateEpoch: 0,
  notified: false,
  gateFalseSince: 0,
  clearReads: 0,
  ...over,
})

describe('SensorDwellStore', () => {
  it('an episode (since, firedCount, lastFiredAt) survives a restart; the read count does not', async () => {
    const world = makeNcRecords()
    const first = new SensorDwellStore({ records: world.records, logger: makeSilentLogger() })
    await first.put(
      episode({
        firedCount: 2,
        lastFiredAt: 5_000,
        clearReads: 1,
        notified: true,
        gateEpoch: 3,
        gateFalseSince: 7_000,
      }),
    )
    const second = new SensorDwellStore({ records: world.records, logger: makeSilentLogger() })
    expect(await second.load()).toEqual([
      episode({
        firedCount: 2,
        lastFiredAt: 5_000,
        notified: true,
        gateEpoch: 3,
        gateFalseSince: 7_000,
      }),
    ])
  })

  it('forget deletes the durable row', async () => {
    const world = makeNcRecords()
    const store = new SensorDwellStore({ records: world.records, logger: makeSilentLogger() })
    await store.put(episode())
    await store.forget(episode())
    const fresh = new SensorDwellStore({ records: world.records, logger: makeSilentLogger() })
    expect(await fresh.load()).toEqual([])
  })

  it('evicts a deleted device from the mirror', async () => {
    const world = makeNcRecords()
    const store = new SensorDwellStore({ records: world.records, logger: makeSilentLogger() })
    await store.put(episode())
    expect(store.evictDevice(41)).toBe(1)
  })
})
