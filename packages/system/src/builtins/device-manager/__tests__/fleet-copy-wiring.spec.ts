/**
 * The two wires `device-manager.addon.ts` owes the fleet copy and the call
 * census — on the real addon, booted over the real settings backend and the
 * real in-memory event bus.
 */
import { EventCategory } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SystemEventBus } from '../../../events/system-event-bus.js'
import { DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS } from '../device-manager-call-census.js'
import { registerCamera, setup } from './device-manager-harness.js'
import { seedDeviceRow } from './settings-store-api.js'

describe('the fleet copy follows a migration applied behind the store', () => {
  it('a row edited in the engine is hidden by the copy until `migration.applied` drops it', async () => {
    const bus = new SystemEventBus()
    const h = await setup({ eventBus: bus })
    const id = await registerCamera(h, 'provider-x', 'cam-1')
    const nameOf = async (): Promise<string | undefined> =>
      (await h.provider.listAll({ projection: 'slim' })).find((d) => d.id === id)?.name
    const before = await nameOf()

    // Exactly what a migration does: the row changes in the engine, and
    // device-manager's own write path never sees it.
    await seedDeviceRow(h.settingsStore, {
      deviceId: id,
      addonId: 'provider-x',
      stableId: 'cam-1',
      type: 'camera',
      name: 'renamed-by-a-migration',
    })
    expect(await nameOf()).toBe(before)

    bus.emit({
      id: 'migration-1',
      timestamp: new Date(),
      source: { type: 'addon', id: 'sqlite-settings' },
      category: EventCategory.MigrationApplied,
      data: { ids: ['m-1'] },
    })
    await new Promise<void>((resolve) => queueMicrotask(resolve))

    expect(await nameOf()).toBe('renamed-by-a-migration')
  })
})

describe('the registered provider is the counted one', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a window of cap calls is logged once, by method and caller, and an idle window is not', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const h = await setup()
    const id = await registerCamera(h, 'provider-x', 'cam-1')
    const censusLines = (): readonly string[] =>
      vi
        .mocked(h.logger.info)
        .mock.calls.map(([message]) => message)
        .filter((message) => message.startsWith('device-manager calls:'))
    vi.advanceTimersByTime(DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS)
    const afterBoot = censusLines().length

    await h.provider.getDevice({ deviceId: id })
    await h.provider.getDevice({ deviceId: id })
    vi.advanceTimersByTime(DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS)

    const lines = censusLines().slice(afterBoot)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('getDevice (unstamped) 2x')

    vi.advanceTimersByTime(DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS)
    expect(censusLines().slice(afterBoot)).toHaveLength(1)
  })
})
