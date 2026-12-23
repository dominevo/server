/**
 * Saving an `events` band that can never record is refused at the cap boundary,
 * and ONLY there: a camera saved that way before the check still loads, and
 * every unrelated write on it (switching it off, a retention edit) passes.
 */
import { describe, expect, it } from 'vitest'
import type { RecordingBand, RecordingConfig } from '@dominevo/types'
import { buildRecordingProvider, type RecordingProviderDeps } from '../recording-provider.js'
import { loadDeviceConfig, saveDeviceConfig, type RecordingConfigsState } from '../config-store.js'
import { makeConfigsState } from './configs-state-fixture.js'

const BAD: RecordingBand = { days: [0, 1, 2], start: '00:00', end: '23:59', mode: 'events' }
const GOOD: RecordingBand = { ...BAD, triggers: { motion: true } }

async function provider(): Promise<{
  state: RecordingConfigsState
  set: (config: RecordingConfig) => Promise<RecordingConfig>
}> {
  const state = await makeConfigsState()
  // Documented type boundary: `setDeviceConfig` reads only `configStore` and the optional hooks.
  const deps = { configStore: state } as unknown as RecordingProviderDeps
  const built = buildRecordingProvider(deps)
  return { state, set: (config) => built.setDeviceConfig({ deviceId: 7, config }) }
}

describe('setDeviceConfig — an events band must be able to record', () => {
  it('refuses a new events band with no trigger, with a typed code', async () => {
    const { set, state } = await provider()
    await expect(set({ enabled: true, bands: [BAD] })).rejects.toMatchObject({
      i18nCode: 'recording.events-band-no-trigger',
    })
    expect((await loadDeviceConfig(state, 7)).bands).toEqual([])
  })

  it('refuses a zero post-buffer', async () => {
    const { set } = await provider()
    await expect(
      set({ enabled: true, bands: [{ ...GOOD, postBufferSec: 0 }] }),
    ).rejects.toMatchObject({ i18nCode: 'recording.events-band-no-post-buffer' })
  })

  it('accepts a band with a trigger', async () => {
    const { set } = await provider()
    await expect(set({ enabled: true, bands: [GOOD] })).resolves.toMatchObject({ enabled: true })
  })

  it('a stored bad band still loads and can be switched off', async () => {
    const { set, state } = await provider()
    await saveDeviceConfig(state, 7, { enabled: true, bands: [BAD] })
    const stored = await loadDeviceConfig(state, 7)
    expect(stored.bands).toHaveLength(1)
    const off = await set({ ...stored, enabled: false })
    expect(off.enabled).toBe(false)
    expect(off.bands).toHaveLength(1)
    await expect(set({ ...off, enabled: true })).resolves.toMatchObject({ enabled: true })
  })

  it('a stored bad band passes an unrelated edit, but not an edit of that band', async () => {
    const { set, state } = await provider()
    await saveDeviceConfig(state, 7, { enabled: true, bands: [BAD] })
    const stored = await loadDeviceConfig(state, 7)
    await expect(set({ ...stored, retention: { maxAgeDays: 3 } })).resolves.toBeDefined()
    await expect(set({ ...stored, bands: [{ ...BAD, end: '12:00' }] })).rejects.toMatchObject({
      i18nCode: 'recording.events-band-no-trigger',
    })
  })

  it('a second bad band is refused even while the first one is tolerated', async () => {
    const { set, state } = await provider()
    await saveDeviceConfig(state, 7, { enabled: true, bands: [BAD] })
    const stored = await loadDeviceConfig(state, 7)
    await expect(
      set({ ...stored, bands: [...stored.bands, { ...BAD, days: [5] }] }),
    ).rejects.toMatchObject({ i18nCode: 'recording.events-band-no-trigger' })
  })

  it('fixing the band by adding a trigger is accepted', async () => {
    const { set, state } = await provider()
    await saveDeviceConfig(state, 7, { enabled: true, bands: [BAD] })
    await expect(set({ enabled: true, bands: [GOOD] })).resolves.toBeDefined()
  })
})
