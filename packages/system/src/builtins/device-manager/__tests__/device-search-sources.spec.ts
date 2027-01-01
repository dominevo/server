/**
 * planning#1200: a search that requires a WRAPPER cap (`camera-streams`) matches the devices
 * bound to it. The wrapper cap counts for compatibility; it is dropped only where values are
 * derived (`fieldsOf`) and where status is read (no read at all when only wrappers remain).
 */
import { describe, expect, it, vi } from 'vitest'
import type { DeviceBindingEntry, DeviceInfo } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { searchDevices, type DeviceSearchDeps } from '../device-search.js'
import type { IScopedLogger } from '@dominevo/types'
import { ambientLightSensorCapability, cameraStreamsCapability } from '@dominevo/types'
import { CapabilityRegistry } from '../../../kernel/capability-registry.js'
import { makeSearchCapSources, registryCapKind } from '../device-search-sources.js'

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

function binding(capName: string): DeviceBindingEntry {
  return { capName, providerAddonId: 'fake', providerNodeId: 'hub', nativeAddonId: 'fake' }
}

function world() {
  const readStatus = vi.fn<DeviceSearchDeps['readStatus']>(async () => ({}))
  const sources = makeSearchCapSources({
    capKind: (cap) => KINDS[cap] ?? null,
    bindingsBatch: async (ids) =>
      ids.map((deviceId) => ({
        deviceId,
        entries: (BOUND[deviceId] ?? []).map(binding),
      })),
    wireableEntry: (cap) => ({ cap, fields: [{ path: 'value' }] }),
    readStatus,
  })
  const deps: DeviceSearchDeps = {
    listDevices: async () => [dev(1), dev(2)],
    listAreas: async () => [],
    kindNames: () => [],
    storedQuantities: async () => new Map(),
    integrationLabels: async () => new Map(),
    ...sources,
    logger: { warn: vi.fn() },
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
    expect(r.items.find((i) => i.id === 1)?.values.map((v) => v.cap)).toEqual(['temperature'])
    expect(readStatus).toHaveBeenCalledWith([1], ['temperature'])
  })

  it('makes no status read at all for a search that requires only wrapper caps', async () => {
    const { deps, readStatus } = world()
    const r = await searchDevices(deps, { requires: { caps: ['camera-streams'] }, limit: 50 })
    expect(r.items).toHaveLength(1)
    expect(readStatus).not.toHaveBeenCalled()
  })
})

describe('deviceManager.search over the REAL registry (planning#1323)', () => {
  function realWorld() {
    const l: IScopedLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      child: vi.fn(() => l),
      withTags: vi.fn(() => l),
    }
    const registry = new CapabilityRegistry(l)
    registry.declareCapability(ambientLightSensorCapability)
    registry.declareCapability(cameraStreamsCapability)
    const sources = makeSearchCapSources({
      capKind: registryCapKind(registry),
      bindingsBatch: async (ids) =>
        ids.map((deviceId) => ({
          deviceId,
          entries: (deviceId === 1
            ? ['ambient-light-sensor', 'camera-streams']
            : ['unknown-cap']
          ).map(binding),
        })),
      wireableEntry: (cap) => ({ cap, fields: [{ path: 'value' }] }),
      readStatus: async () => ({}),
    })
    const deps: DeviceSearchDeps = {
      listDevices: async () => [dev(1), dev(2)],
      listAreas: async () => [],
      kindNames: () => [],
      storedQuantities: async () => new Map(),
      integrationLabels: async () => new Map(),
      ...sources,
      logger: { warn: vi.fn() },
    }
    return deps
  }

  it('a device-native cap (kind unset in its definition) is judged, so its device is compatible', async () => {
    const r = await searchDevices(realWorld(), {
      requires: { caps: ['ambient-light-sensor'] },
      limit: 50,
    })
    expect(r.items.map((i) => i.id)).toEqual([1])
  })

  it('a wrapper cap still counts, an undeclared cap is still no binding', async () => {
    const deps = realWorld()
    const w = await searchDevices(deps, { requires: { caps: ['camera-streams'] }, limit: 50 })
    expect(w.items.map((i) => i.id)).toEqual([1])
    const u = await searchDevices(deps, { requires: { caps: ['unknown-cap'] }, limit: 50 })
    expect(u.compatibleTotal).toBe(0)
  })
})
