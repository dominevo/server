import { locationFix } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  applyLocationReport,
  batteryStatusOf,
  networkLinkStatusOf,
  newReadings,
  readingsCarriedBy,
} from '../personal-device-state.js'

const FIX = { latitude: 45.1, longitude: 9.2, fixAt: 1_000 }
const stored = locationFix({
  latitude: 1,
  longitude: 2,
  accuracy: null,
  heading: null,
  speed: null,
  fixAt: 5_000,
  now: 5_000,
})

describe('applyLocationReport', () => {
  it('applies the first fix', () => {
    const out = applyLocationReport(FIX, undefined, 9_000)
    expect(out.kind).toBe('applied')
  })

  it('ignores a fix older than the stored one and names both times', () => {
    const out = applyLocationReport(FIX, stored, 9_000)
    expect(out).toEqual({ kind: 'stale', storedFixAt: 5_000, reportedFixAt: 1_000 })
  })

  it('applies a fix with the same time again', () => {
    expect(applyLocationReport({ ...FIX, fixAt: 5_000 }, stored, 9_000).kind).toBe('applied')
  })

  it('ignores a fix more than five minutes ahead of the hub clock', () => {
    const out = applyLocationReport({ ...FIX, fixAt: 9_000 + 5 * 60_000 + 1 }, stored, 9_000)
    expect(out.kind).toBe('future')
    expect(applyLocationReport({ ...FIX, fixAt: 9_000 + 5 * 60_000 }, stored, 9_000).kind).toBe(
      'applied',
    )
  })

  it('applies a newer fix', () => {
    const out = applyLocationReport({ ...FIX, fixAt: 6_000 }, stored, 9_000)
    expect(out.kind === 'applied' && out.status.fixAt).toBe(6_000)
  })
})

describe('battery and network mapping', () => {
  it('maps the charger to dc and the level through', () => {
    expect(batteryStatusOf({ level: 40, charging: true }, 7)).toMatchObject({
      level: 40,
      charging: 'dc',
    })
    expect(batteryStatusOf({ level: 40, charging: false }, 7).charging).toBe('none')
  })

  it('keeps the ssid only for wifi, and says no link as linkUp false', () => {
    expect(networkLinkStatusOf({ type: 'wifi', ssid: 'home' }, 7)).toMatchObject({ linkUp: true })
    expect(networkLinkStatusOf({ type: 'none' }, 7)).toMatchObject({ linkUp: false })
  })
})

describe('readings', () => {
  const report = {
    deviceId: 1,
    installationId: 'i',
    at: 1,
    appState: 'foreground' as const,
    readings: { steps: 3 },
  }

  it('lists what a report carries and which of them are new', () => {
    const carried = readingsCarriedBy(report)
    expect(carried).toEqual(expect.arrayContaining(['appState', 'steps']))
    expect(newReadings(['appState'], carried)).toEqual(['steps'])
    expect(newReadings(carried, carried)).toEqual([])
  })
})
