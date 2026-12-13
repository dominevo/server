/**
 * planning#1200: a search that requires a WRAPPER cap (`camera-streams`) matches the devices
 * bound to it. The wrapper cap counts for compatibility; it is dropped only where values are
 * derived (`fieldsOf`) and where status is read (`statusCaps`).
 */
import { describe, expect, it, vi } from 'vitest'
import type { CapabilityDefinition, DeviceBindingEntry, DeviceInfo } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { searchDevices, type DeviceSearchDeps } from '../device-search.js'
import { makeSearchCapSources } from '../device-search-sources.js'

const KINDS: Record<string, string> = { 'camera-streams': 'wrapper', temperature: 'device' }
const BOUND: Record<number, readonly string[]> = {
  1: ['camera-streams', 'temperature'],
  2: ['temperature'],
}

function dev(id: number): DeviceInfo {
  return {
    id,
    stableId: `s${id}`,
    addonId: 'fake',
    type: DeviceType.Camera,
    name: `Device ${id}`,
    location: null,
    disabled: false,
    parentDeviceId: null,
    online: true,
    features: [],
    isCamera: false,
    config: {},
  }
}

function world() {
  const readStatus = vi.fn<DeviceSearchDeps['readStatus']>(async () => ({}))
  const sources = makeSearchCapSources({
    registry: {
      getDefinition: (cap) => {
        const kind = KINDS[cap]
        // Fake → definition: only `kind` is read by the sources under test.
        return kind === undefined ? null : ({ kind } as unknown as CapabilityDefinition)
      },
    },
    bindingsBatch: async (ids) =>
      ids.map((deviceId) => ({
        deviceId,
        entries: (BOUND[deviceId] ?? []).map(
          (capName) => ({ capName }) as unknown as DeviceBindingEntry,
        ),
      })),
    wireableEntry: (cap) => ({ cap, fields: [{ path: 'value' }] }),
  })
  const deps: DeviceSearchDeps = {
    listDevices: async () => [dev(1), dev(2)],
    listAreas: async () => [],
    integrationLabels: async () => new Map(),
    boundCaps: sources.boundCaps,
    fieldsOf: sources.fieldsOf,
    readStatus: (ids, caps) => readStatus(ids, sources.statusCaps(caps)),
    roomNameOf: () => null,
    logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
  }
  return { deps, readStatus }
}

describe('deviceManager.search requires a wrapper cap (planning#1200)', () => {
  it('matches the device bound to camera-streams and not the one without it', async () => {
    const { deps } = world()
    const r = await searchDevices(deps, { requires: { caps: ['camera-streams'] }, limit: 50 })
    expect(r.items.map((i) => i.id)).toEqual([1])
    expect(r.compatibleTotal).toBe(1)
    expect(r.hiddenIncompatible).toBe(1)
  })

  it('derives no values and reads no status for the wrapper cap, but still for a regular one', async () => {
    const { deps, readStatus } = world()
    const r = await searchDevices(deps, {
      requires: { caps: ['camera-streams', 'temperature'], mode: 'all' },
      limit: 50,
    })
    const item = r.items.find((i) => i.id === 1)
    expect(item?.values.map((v) => v.cap)).toEqual(['temperature'])
    expect(readStatus).toHaveBeenCalledWith([1], ['temperature'])
  })
})
