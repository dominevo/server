/**
 * Removing a device drops its id from every device's linked-devices slot
 * (planning#1444): the picks and the tracked / shown / hidden choices. The
 * camera keeps its other ids, a camera that never named the device is not
 * written, and a failing write is a failed step the cleanup retries.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LINKED_IDS_CONFIG_KEY,
  LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY,
  LINKED_NOTIFICATION_SHOWN_CONFIG_KEY,
  LINKED_TRACKED_IDS_CONFIG_KEY,
  LINKED_UPDATED_AT_CONFIG_KEY,
} from '../device-linked-devices.js'
import { REMOVAL_RETRY_DELAYS_MS } from '../removal-cleanup.js'
import { registerCamera, setup } from './device-manager-harness.js'

async function world() {
  const h = await setup()
  const cam = await registerCamera(h, 'provider-a', 'cam')
  const other = await registerCamera(h, 'provider-a', 'other-cam')
  const sensor = await registerCamera(h, 'provider-a', 'sensor')
  const keep = await registerCamera(h, 'provider-a', 'keep')
  await h.settings.writeDeviceStore(cam, {
    host: '10.0.0.1',
    [LINKED_IDS_CONFIG_KEY]: [sensor, keep],
    [LINKED_TRACKED_IDS_CONFIG_KEY]: [sensor, keep],
    [LINKED_NOTIFICATION_SHOWN_CONFIG_KEY]: [sensor],
    [LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY]: [keep],
    [LINKED_UPDATED_AT_CONFIG_KEY]: 5,
  })
  await h.settings.writeDeviceStore(other, { [LINKED_IDS_CONFIG_KEY]: [keep] })
  return { h, cam, other, sensor, keep }
}

describe('removing a device drops it from the linked-devices slots', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('strips the id from all four lists, keeps the rest, and leaves non-holders unwritten', async () => {
    const { h, cam, other, sensor, keep } = await world()
    const writes = vi.mocked(h.settings.writeDeviceStore)
    writes.mockClear()

    await h.provider.removeDevice({ deviceId: sensor })

    const blob = await h.settings.readDeviceStore(cam)
    expect(blob[LINKED_IDS_CONFIG_KEY]).toEqual([keep])
    expect(blob[LINKED_TRACKED_IDS_CONFIG_KEY]).toEqual([keep])
    expect(blob[LINKED_NOTIFICATION_SHOWN_CONFIG_KEY]).toEqual([])
    expect(blob[LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY]).toEqual([keep])
    expect(blob['host']).toBe('10.0.0.1')
    expect(Number(blob[LINKED_UPDATED_AT_CONFIG_KEY])).toBeGreaterThan(5)
    expect(writes.mock.calls.map((c) => c[0])).not.toContain(other)
    expect(await h.settings.readDeviceStore(other)).toEqual({ [LINKED_IDS_CONFIG_KEY]: [keep] })
  })

  it('a failing write is a failed step, retried until it lands', async () => {
    const { h, cam, sensor, keep } = await world()
    const real = h.settings.writeDeviceStore.getMockImplementation()
    let fail = true
    vi.mocked(h.settings.writeDeviceStore).mockImplementation(async (id, patch) => {
      if (fail && id === cam) throw new Error('disk busy')
      return real === undefined ? undefined : real(id, patch)
    })

    await h.provider.removeDevice({ deviceId: sensor })
    const warned = vi
      .mocked(h.logger.warn)
      .mock.calls.find(
        (c) => c[0] === 'device removal cleanup incomplete — failed steps are retried',
      )
    expect(warned?.[1]).toMatchObject({
      tags: { deviceId: sensor },
      meta: { failed: ['linked-devices'] },
    })
    expect((await h.settings.readDeviceStore(cam))[LINKED_IDS_CONFIG_KEY]).toEqual([sensor, keep])

    fail = false
    await vi.advanceTimersByTimeAsync(REMOVAL_RETRY_DELAYS_MS[0] ?? 0)
    expect((await h.settings.readDeviceStore(cam))[LINKED_IDS_CONFIG_KEY]).toEqual([keep])
  })
})
