/**
 * The notification centre re-reads the site modes when the mode event arrives (planning#1137): the
 * schedule site it judges rules with follows a season or holiday change without waiting for the
 * reload tick, and it lets go of the subscription when it stops.
 */
import type { SiteModesReading } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

function reading(season: 'summer' | 'winter', holiday: boolean): SiteModesReading {
  return { season, holiday, nextChangeAtMs: null }
}

async function startCenter(modes: { value: SiteModesReading }) {
  const listeners = new Set<() => void>()
  const unsubscribe = vi.fn()
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => [],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Camera',
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
    readSiteReading: async () => ({ location: null, timeZone: 'Europe/Rome' }),
    readSiteModes: async () => modes.value,
    subscribeSiteModesChanged: (onChange) => {
      listeners.add(onChange)
      return () => {
        unsubscribe()
        listeners.delete(onChange)
      }
    },
  })
  centers.push(center)
  await center.start({ evaluation: true })
  return { center, listeners, unsubscribe }
}

describe('the centre follows a site mode change', () => {
  it('re-reads the modes on the event, so the schedule site carries the new season and holiday', async () => {
    const modes = { value: reading('summer', false) }
    const { center, listeners } = await startCenter(modes)
    expect(center.scheduleSite()?.modes).toEqual(reading('summer', false))
    expect(listeners.size).toBe(1)

    modes.value = reading('winter', true)
    for (const notify of listeners) notify()
    await vi.waitFor(() => expect(center.scheduleSite()?.modes).toEqual(reading('winter', true)))
  })

  it('without the event the site keeps the old modes (the event is what moves it)', async () => {
    const modes = { value: reading('summer', false) }
    const { center } = await startCenter(modes)
    modes.value = reading('winter', true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(center.scheduleSite()?.modes).toEqual(reading('summer', false))
  })

  it('stopping lets go of the subscription', async () => {
    const { center, listeners, unsubscribe } = await startCenter({
      value: reading('summer', false),
    })
    await center.stop()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(listeners.size).toBe(0)
  })
})
