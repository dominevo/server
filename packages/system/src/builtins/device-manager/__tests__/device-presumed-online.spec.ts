/**
 * planning#1580 — after a restart, an integration that answered while its driver
 * said nothing about a device makes that device online by ASSUMPTION. Over a
 * stored offline that assumption is not a recovery, and the slice says so until
 * the driver (or the device itself) confirms it.
 */
import type { IScopedLogger, StateRefreshPolicy } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StateRefreshPolicyRegistry } from '../../../kernel/state-refresh-policies.js'
import { startStateRefresh } from '../state-refresh-wiring.js'
import { harness } from './mirror-harness.js'

const POLICY: StateRefreshPolicy = {
  integrationId: 'acct-1',
  minIntervalMs: 15_000,
  batch: true,
  push: 'none',
}
const FIRST_READ_MS = 15_001

const noopLogger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => noopLogger,
  withTags: () => noopLogger,
}

/** The construction seed of every device (`BaseDevice`). */
const SEED = { online: true, lastChangedAt: 5_000, unknown: true }

function restartedOver(stored: Readonly<Record<string, unknown>>) {
  const h = harness()
  const policies = new StateRefreshPolicyRegistry()
  policies.set('in-process', { deviceId: 7, addonId: 'provider-x', policy: POLICY })
  const stop = startStateRefresh({
    mirror: h.mirror,
    logger: noopLogger,
    policies,
    refresh: async () => undefined,
    resubscribe: async () => undefined,
  })
  h.mirror.seedMirror(7, { 'device-status': { ...stored } })
  h.mirror.applySingleCapUpdate(7, 'device-status', SEED)
  return { h, stop, slice: () => h.mirror.capSlice(7, 'device-status') }
}

describe('an online nobody confirmed (planning#1580)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })
  afterEach(() => vi.useRealTimers())

  it('over a stored offline the released online is presumed', async () => {
    const { slice, stop } = restartedOver({ online: false, lastChangedAt: 1_000 })
    await vi.advanceTimersByTimeAsync(FIRST_READ_MS)
    expect(slice()).toMatchObject({ online: true, presumed: true })
    expect(slice()).not.toHaveProperty('unknown')
    stop()
  })

  it('over a stored online nothing is presumed', async () => {
    const { slice, stop } = restartedOver({ online: true, lastChangedAt: 1_000 })
    await vi.advanceTimersByTimeAsync(FIRST_READ_MS)
    expect(slice()).toMatchObject({ online: true })
    expect(slice()).not.toHaveProperty('presumed')
    stop()
  })

  it('a second restart keeps the assumption: the last confirmed reading is still offline', async () => {
    const { slice, stop } = restartedOver({ online: true, lastChangedAt: 1_000, presumed: true })
    expect(slice()).toMatchObject({ unknown: true, presumed: true })
    await vi.advanceTimersByTimeAsync(FIRST_READ_MS)
    expect(slice()).toMatchObject({ online: true, presumed: true })
    stop()
  })

  it("the driver's own online ends it", async () => {
    const { h, slice, stop } = restartedOver({ online: false, lastChangedAt: 1_000 })
    await vi.advanceTimersByTimeAsync(FIRST_READ_MS)
    expect(
      h.mirror.applySingleCapUpdate(7, 'device-status', { online: true, lastChangedAt: 5_000 }),
    ).toBe(true)
    expect(slice()).not.toHaveProperty('presumed')
    stop()
  })

  it('a device heard from after the stored offline is confirmed; an older sighting is not', async () => {
    const { h, slice, stop } = restartedOver({ online: false, lastChangedAt: 1_000 })
    await vi.advanceTimersByTimeAsync(FIRST_READ_MS)
    const releasedAt = Date.now()
    h.mirror.applySingleCapUpdate(7, 'device-status', { ...SEED, lastSeenAt: 900 })
    expect(slice()).toMatchObject({ online: true, presumed: true })
    h.mirror.applySingleCapUpdate(7, 'device-status', { ...SEED, lastSeenAt: releasedAt + 1 })
    expect(slice()).toMatchObject({ online: true, lastSeenAt: releasedAt + 1 })
    expect(slice()).not.toHaveProperty('presumed')
    stop()
  })

  it('a driver that goes from offline to "not known" does not make the device answer', async () => {
    const { h, slice, stop } = restartedOver({ online: true, lastChangedAt: 1_000 })
    // Before the integration answered: the offline is held, and is what the release applies.
    h.mirror.applySingleCapUpdate(7, 'device-status', { online: false, lastChangedAt: 6_000 })
    h.mirror.applySingleCapUpdate(7, 'device-status', SEED)
    expect(slice()).toMatchObject({ unknown: true })
    await vi.advanceTimersByTimeAsync(FIRST_READ_MS)
    expect(slice()).toMatchObject({ online: false })
    // After it: the presumption is over a stored offline.
    h.mirror.applySingleCapUpdate(7, 'device-status', SEED)
    expect(slice()).toMatchObject({ online: true, presumed: true })
    stop()
  })
})
