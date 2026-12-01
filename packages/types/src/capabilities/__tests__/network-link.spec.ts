import { describe, expect, it } from 'vitest'
import {
  NETWORK_LINK_UNKNOWN,
  NetworkLinkStatusSchema,
  sameNetworkLink,
  signalPercentFromBars,
  signalPercentFromLqi,
  signalPercentFromRssi,
} from '../network-link.cap.js'

describe('network-link — the seed is unknown, not a wire', () => {
  it('seeds with type unknown and no signal, and the schema accepts it', () => {
    expect(NetworkLinkStatusSchema.parse(NETWORK_LINK_UNKNOWN)).toEqual({
      type: 'unknown',
      signal: null,
      lastUpdated: 0,
    })
  })

  it('refuses a signal outside 0..100 — a provider must normalise, never pass through', () => {
    expect(() =>
      NetworkLinkStatusSchema.parse({
        type: 'wifi',
        signal: 250,
        lastUpdated: 1,
      }),
    ).toThrow()
  })
})

describe('signalPercentFromBars', () => {
  it('maps 0..4 bars linearly to 0..100', () => {
    expect(signalPercentFromBars(0, 4)).toBe(0)
    expect(signalPercentFromBars(1, 4)).toBe(25)
    expect(signalPercentFromBars(3, 4)).toBe(75)
    expect(signalPercentFromBars(4, 4)).toBe(100)
  })

  it('is null for an absent, non-finite or out-of-range reading', () => {
    expect(signalPercentFromBars(undefined, 4)).toBeNull()
    expect(signalPercentFromBars(Number.NaN, 4)).toBeNull()
    expect(signalPercentFromBars(5, 4)).toBeNull()
    expect(signalPercentFromBars(-1, 4)).toBeNull()
    expect(signalPercentFromBars(2, 0)).toBeNull()
  })
})

describe('signalPercentFromRssi', () => {
  it('maps -100..-50 dBm linearly to 0..100 and clamps beyond', () => {
    expect(signalPercentFromRssi(-100)).toBe(0)
    expect(signalPercentFromRssi(-75)).toBe(50)
    expect(signalPercentFromRssi(-50)).toBe(100)
    expect(signalPercentFromRssi(-30)).toBe(100)
    expect(signalPercentFromRssi(-120)).toBe(0)
  })

  it('is null for an absent, non-finite or positive value — that is not an RSSI', () => {
    expect(signalPercentFromRssi(undefined)).toBeNull()
    expect(signalPercentFromRssi(Number.POSITIVE_INFINITY)).toBeNull()
    expect(signalPercentFromRssi(12)).toBeNull()
  })
})

describe('signalPercentFromLqi', () => {
  it('maps 0..255 linearly to 0..100', () => {
    expect(signalPercentFromLqi(0)).toBe(0)
    expect(signalPercentFromLqi(255)).toBe(100)
    expect(signalPercentFromLqi(128)).toBe(50)
  })

  it('is null for an absent, null, non-finite or out-of-range value', () => {
    expect(signalPercentFromLqi(undefined)).toBeNull()
    expect(signalPercentFromLqi(null)).toBeNull()
    expect(signalPercentFromLqi(Number.NaN)).toBeNull()
    expect(signalPercentFromLqi(256)).toBeNull()
    expect(signalPercentFromLqi(-1)).toBeNull()
  })
})

describe('network-link — mesh link fields', () => {
  it('accepts a zigbee/thread link with lqi and a parent device, null parent = unknown', () => {
    const z = NetworkLinkStatusSchema.parse({
      type: 'zigbee',
      signal: 50,
      lqi: 128,
      parentDeviceId: 7,
      lastUpdated: 1,
    })
    expect(z.parentDeviceId).toBe(7)
    expect(
      NetworkLinkStatusSchema.parse({
        type: 'thread',
        signal: null,
        lqi: null,
        parentDeviceId: null,
        lastUpdated: 1,
      }).parentDeviceId,
    ).toBeNull()
  })

  it('refuses an lqi outside 0..255 and a fractional parent id', () => {
    expect(() =>
      NetworkLinkStatusSchema.parse({
        type: 'zigbee',
        signal: 1,
        lqi: 300,
        lastUpdated: 1,
      }),
    ).toThrow()
    expect(() =>
      NetworkLinkStatusSchema.parse({
        type: 'zigbee',
        signal: 1,
        parentDeviceId: 1.5,
        lastUpdated: 1,
      }),
    ).toThrow()
  })
})

describe('sameNetworkLink', () => {
  const base = { type: 'zigbee', signal: 50, lqi: 128, parentDeviceId: 7, lastUpdated: 1 } as const
  it('ignores the clock, sees every other field, and never equals nothing', () => {
    expect(sameNetworkLink({ ...base, lastUpdated: 99 }, base)).toBe(true)
    expect(sameNetworkLink({ ...base, parentDeviceId: null }, base)).toBe(false)
    expect(sameNetworkLink(null, base)).toBe(false)
    expect(sameNetworkLink(undefined, base)).toBe(false)
  })
})
