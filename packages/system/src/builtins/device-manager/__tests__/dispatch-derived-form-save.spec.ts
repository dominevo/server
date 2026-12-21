import { describe, it, expect, vi } from 'vitest'
import type { CapabilityDefinition } from '@dominevo/types'
import { dispatchDerivedFormSave, type DerivedFormSaveSurface } from '../device-aggregation.js'

/** A definition that declares exactly these methods (the dispatcher reads only `methods`). */
function declaring(...names: string[]): CapabilityDefinition {
  const methods: Record<string, unknown> = {}
  for (const n of names) methods[n] = {}
  return { name: 'x', methods } as unknown as CapabilityDefinition
}

describe('dispatchDerivedFormSave', () => {
  it('routes to setSettings when the provider exposes it (day-night / image-settings)', async () => {
    const setSettings = vi.fn().mockResolvedValue(undefined)
    const provider: DerivedFormSaveSurface = { setSettings }

    await dispatchDerivedFormSave(
      'day-night',
      42,
      { dayNight_mode: 'night' },
      provider,
      'day-night',
      declaring('setSettings'),
    )

    expect(setSettings).toHaveBeenCalledWith({ deviceId: 42, settings: { mode: 'night' } })
  })

  it('routes to setProfile when the provider exposes it (stream-params) — never calls setSettings', async () => {
    const setProfile = vi.fn().mockResolvedValue(undefined)
    const provider: DerivedFormSaveSurface = { setProfile }

    await dispatchDerivedFormSave(
      'stream-params',
      7,
      { streamMain_codec: 'h265' },
      provider,
      'stream-params',
      declaring('setProfile'),
    )

    expect(setProfile).toHaveBeenCalledWith({
      deviceId: 7,
      profile: 'main',
      patch: { codec: 'h265' },
    })
  })

  it('prefers setSettings over setProfile when a provider exposes both', async () => {
    const setSettings = vi.fn().mockResolvedValue(undefined)
    const setProfile = vi.fn().mockResolvedValue(undefined)
    const provider: DerivedFormSaveSurface = { setSettings, setProfile }

    await dispatchDerivedFormSave(
      'day-night',
      1,
      { dayNight_mode: 'day' },
      provider,
      'day-night',
      declaring('setSettings', 'setProfile'),
    )

    expect(setSettings).toHaveBeenCalledTimes(1)
    expect(setProfile).not.toHaveBeenCalled()
  })

  it('throws when the provider exposes neither method', async () => {
    await expect(
      dispatchDerivedFormSave('day-night', 1, {}, {}, 'day-night', declaring()),
    ).rejects.toThrow(/exposes neither setSettings nor setProfile/)
  })

  it('a forked proxy where every name is a function: the cap declares setProfile, so setSettings is never called (planning#1433)', async () => {
    const setProfile = vi.fn().mockResolvedValue(undefined)
    const setSettings = vi.fn().mockResolvedValue(undefined)
    const proxy = new Proxy(
      {},
      { get: (_t, prop) => (prop === 'setProfile' ? setProfile : setSettings) },
    )
    await dispatchDerivedFormSave(
      'stream-params',
      7,
      { streamMain_codec: 'h265' },
      proxy,
      'stream-params',
      declaring('setProfile'),
    )
    expect(setSettings).not.toHaveBeenCalled()
    expect(setProfile).toHaveBeenCalledTimes(1)
  })
})
