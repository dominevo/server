import { describe, expect, it } from 'vitest'
import {
  hasFunctionCapOf,
  nativeCapNamesOf,
  type NativeCapsDeps,
  type RemoteNativeCaps,
} from '../device-bindings-store.js'

function depsOf(opts: {
  readonly local?: readonly string[]
  readonly push?: readonly string[]
  readonly cluster?: readonly { capName: string; addonId: string; nodeId: string }[]
}): NativeCapsDeps {
  const remote: RemoteNativeCaps = new Map()
  if (opts.push !== undefined) {
    remote.set(
      7,
      new Map(opts.push.map((cap) => [cap, { addonId: 'w', nodeId: 'agent-1' }] as const)),
    )
  }
  return {
    ctx: {
      kernel: {
        localNodeId: 'hub',
        listClusterNativeCapsForDevice: () =>
          (opts.cluster ?? []).map((c) => ({ ...c, deviceId: 7 })),
      },
    },
    capabilityRegistry: { getNativeCapsForDevice: () => opts.local ?? [] },
    remoteNativeCaps: remote,
  }
}

describe('nativeCapNamesOf / hasFunctionCapOf', () => {
  it('unions the local, push-fed and cluster feeds once each, skipping hub-local cluster rows', () => {
    const deps = depsOf({
      local: ['battery'],
      push: ['battery', 'switch'],
      cluster: [
        { capName: 'switch', addonId: 'w', nodeId: 'agent-1' },
        { capName: 'temperature', addonId: 'w', nodeId: 'agent-1' },
        { capName: 'humidity', addonId: 'w', nodeId: 'hub' },
      ],
    })
    expect(nativeCapNamesOf(deps, 7)).toEqual(['battery', 'switch', 'temperature'])
  })

  it('is unknown (undefined) while no native cap is registered', () => {
    expect(hasFunctionCapOf(depsOf({}), 7)).toBeUndefined()
  })

  it('is false for diagnostic-only caps and true with one function cap', () => {
    expect(hasFunctionCapOf(depsOf({ push: ['battery', 'network-link'] }), 7)).toBe(false)
    expect(hasFunctionCapOf(depsOf({ push: ['battery', 'temperature'] }), 7)).toBe(true)
    expect(
      hasFunctionCapOf(depsOf({ cluster: [{ capName: 'switch', addonId: 'w', nodeId: 'a' }] }), 7),
    ).toBe(true)
  })
})
