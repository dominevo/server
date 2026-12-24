import { describe, it, expect } from 'vitest'
import { HubNodeRegistry } from '../../moleculer/node-registry.js'
import type { RegisterNodeParams } from '../../moleculer/node-registry.js'

function params(nodeId: string, addons: Array<[string, string[]]>): RegisterNodeParams {
  return { nodeId, addons: addons.map(([addonId, capabilities]) => ({ addonId, capabilities })) }
}

describe('HubNodeRegistry', () => {
  it('stores a node manifest and exposes it as a flat (nodeId, addonId, capName) view', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(params('hub/reolink', [['reolink', ['switch', 'ptz']]]))
    const flat = reg.listEntries()
    expect(flat).toEqual([
      { nodeId: 'hub/reolink', addonId: 'reolink', capName: 'switch' },
      { nodeId: 'hub/reolink', addonId: 'reolink', capName: 'ptz' },
    ])
  })

  it('registerNode REPLACES the node entire cap set atomically (idempotent)', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(params('hub/reolink', [['reolink', ['switch', 'ptz']]]))
    reg.registerNode(params('hub/reolink', [['reolink', ['switch']]]))
    expect(reg.listEntries()).toEqual([
      { nodeId: 'hub/reolink', addonId: 'reolink', capName: 'switch' },
    ])
  })

  it('removeNode drops every entry for that node', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(params('hub/a', [['a', ['cap-a']]]))
    reg.registerNode(params('hub/b', [['b', ['cap-b']]]))
    reg.removeNode('hub/a')
    expect(reg.listEntries()).toEqual([{ nodeId: 'hub/b', addonId: 'b', capName: 'cap-b' }])
  })

  it('getNodeManifest returns the addons for a node, or undefined when unknown', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(params('hub/a', [['a', ['cap-a']]]))
    expect(reg.getNodeManifest('hub/a')).toEqual([{ addonId: 'a', capabilities: ['cap-a'] }])
    expect(reg.getNodeManifest('hub/unknown')).toBeUndefined()
  })

  it('listEntries reflects multiple addons on one node', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(
      params('dev-agent-0', [
        ['x', ['c1']],
        ['y', ['c2', 'c3']],
      ]),
    )
    expect(reg.listEntries()).toHaveLength(3)
  })

  it('stores device-scoped nativeCaps from the manifest (including addonId) and exposes them per node', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      nodeId: 'hub/reolink',
      addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
      nativeCaps: [
        { capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12] },
        { capName: 'ptz', addonId: 'provider-reolink', deviceIds: [7] },
      ],
    })
    expect(reg.getNodeNativeCaps('hub/reolink')).toEqual([
      { capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12] },
      { capName: 'ptz', addonId: 'provider-reolink', deviceIds: [7] },
    ])
  })

  it('addonId defaults to empty string when absent (backward compat for older workers)', () => {
    const reg = new HubNodeRegistry()
    // Omit addonId to simulate an older worker that sends the pre-Task-13 payload.
    reg.registerNode({
      nodeId: 'hub/reolink',
      addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
      nativeCaps: [
        { capName: 'switch', deviceIds: [7] } as {
          capName: string
          addonId: string
          deviceIds: number[]
        },
      ],
    })
    const caps = reg.getNodeNativeCaps('hub/reolink')
    expect(caps?.[0]).toMatchObject({ capName: 'switch', addonId: '', deviceIds: [7] })
  })

  it('a re-handshake REPLACES nativeCaps atomically (idempotent)', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      nodeId: 'hub/reolink',
      addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
      nativeCaps: [{ capName: 'switch', addonId: 'provider-reolink', deviceIds: [7] }],
    })
    reg.registerNode({
      nodeId: 'hub/reolink',
      addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
      nativeCaps: [
        { capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12, 15] },
        { capName: 'ptz', addonId: 'provider-reolink', deviceIds: [7] },
      ],
    })
    expect(reg.getNodeNativeCaps('hub/reolink')).toEqual([
      { capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12, 15] },
      { capName: 'ptz', addonId: 'provider-reolink', deviceIds: [7] },
    ])
  })

  it('listNativeCapEntries gives a flat (nodeId, addonId, capName, deviceId) view across all nodes', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      nodeId: 'hub/reolink',
      addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
      nativeCaps: [{ capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12] }],
    })
    expect(reg.listNativeCapEntries()).toEqual([
      { nodeId: 'hub/reolink', addonId: 'provider-reolink', capName: 'switch', deviceId: 7 },
      { nodeId: 'hub/reolink', addonId: 'provider-reolink', capName: 'switch', deviceId: 12 },
    ])
  })

  it('removeNode drops a node nativeCaps too', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      nodeId: 'hub/reolink',
      addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
      nativeCaps: [{ addonId: 'reolink', capName: 'switch', deviceIds: [7] }],
    })
    reg.removeNode('hub/reolink')
    expect(reg.getNodeNativeCaps('hub/reolink')).toBeUndefined()
    expect(reg.listNativeCapEntries()).toEqual([])
  })

  it('a node that registers without nativeCaps yields an empty native-cap view', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(params('hub/a', [['a', ['cap-a']]]))
    expect(reg.getNodeNativeCaps('hub/a')).toEqual([])
    expect(reg.listNativeCapEntries()).toEqual([])
  })

  describe('listNativeCapEntriesForDevice — indexed per-device view', () => {
    const flatForDevice = (reg: HubNodeRegistry, deviceId: number) =>
      reg.listNativeCapEntries().filter((e) => e.deviceId === deviceId)

    it('matches the filtered flat view across multiple nodes + devices', () => {
      const reg = new HubNodeRegistry()
      reg.registerNode({
        nodeId: 'hub/reolink',
        addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
        nativeCaps: [
          { capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12] },
          { capName: 'ptz', addonId: 'provider-reolink', deviceIds: [7] },
        ],
      })
      reg.registerNode({
        nodeId: 'agent-1',
        addons: [{ addonId: 'hikvision', capabilities: ['onvif'] }],
        nativeCaps: [
          { capName: 'motion-zones', addonId: 'provider-hikvision', deviceIds: [7, 99] },
        ],
      })

      // device 7 is served by BOTH nodes — the index must aggregate them.
      expect(reg.listNativeCapEntriesForDevice(7)).toEqual(flatForDevice(reg, 7))
      expect(reg.listNativeCapEntriesForDevice(7)).toHaveLength(3)
      expect(reg.listNativeCapEntriesForDevice(12)).toEqual(flatForDevice(reg, 12))
      expect(reg.listNativeCapEntriesForDevice(99)).toEqual(flatForDevice(reg, 99))
      expect(reg.listNativeCapEntriesForDevice(404)).toEqual([])
    })

    it('a re-handshake REPLACES the node rows (no duplicates, drops gone devices)', () => {
      const reg = new HubNodeRegistry()
      reg.registerNode({
        nodeId: 'hub/reolink',
        addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
        nativeCaps: [{ capName: 'switch', addonId: 'provider-reolink', deviceIds: [7, 12] }],
      })
      // Re-handshake: device 12 dropped, ptz gained on 7.
      reg.registerNode({
        nodeId: 'hub/reolink',
        addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
        nativeCaps: [
          { capName: 'switch', addonId: 'provider-reolink', deviceIds: [7] },
          { capName: 'ptz', addonId: 'provider-reolink', deviceIds: [7] },
        ],
      })
      expect(reg.listNativeCapEntriesForDevice(7)).toEqual(flatForDevice(reg, 7))
      expect(reg.listNativeCapEntriesForDevice(7)).toHaveLength(2)
      expect(reg.listNativeCapEntriesForDevice(12)).toEqual([])
    })

    it('removeNode clears that node device rows but leaves other nodes', () => {
      const reg = new HubNodeRegistry()
      reg.registerNode({
        nodeId: 'hub/reolink',
        addons: [{ addonId: 'reolink', capabilities: ['onvif'] }],
        nativeCaps: [{ capName: 'switch', addonId: 'provider-reolink', deviceIds: [7] }],
      })
      reg.registerNode({
        nodeId: 'agent-1',
        addons: [{ addonId: 'hikvision', capabilities: ['onvif'] }],
        nativeCaps: [{ capName: 'motion-zones', addonId: 'provider-hikvision', deviceIds: [7] }],
      })
      reg.removeNode('hub/reolink')
      expect(reg.listNativeCapEntriesForDevice(7)).toEqual(flatForDevice(reg, 7))
      expect(reg.listNativeCapEntriesForDevice(7)).toEqual([
        { nodeId: 'agent-1', addonId: 'provider-hikvision', capName: 'motion-zones', deviceId: 7 },
      ])
    })
  })
})

describe('HubNodeRegistry — rootPackage (runtime-updatable node packages)', () => {
  it('stores the root-package identity from the manifest and exposes it per node', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      ...params('agent-a', [['agent-runtime', ['server-management']]]),
      rootPackage: { name: '@dominevo/server', version: '1.1.40' },
    })
    expect(reg.getNodeRootPackage('agent-a')).toEqual({
      name: '@dominevo/server',
      version: '1.1.40',
    })
    expect(reg.getNodeRootPackage('unknown-node')).toBeNull()
  })

  it('a re-handshake without rootPackage clears it (atomic replace)', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      ...params('agent-a', [['agent-runtime', ['server-management']]]),
      rootPackage: { name: '@dominevo/server', version: '1.1.40' },
    })
    reg.registerNode(params('agent-a', [['agent-runtime', ['server-management']]]))
    expect(reg.getNodeRootPackage('agent-a')).toBeNull()
  })

  it('a re-handshake with a new version replaces the old one', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      ...params('agent-a', [['agent-runtime', ['server-management']]]),
      rootPackage: { name: '@dominevo/server', version: '1.1.40' },
    })
    reg.registerNode({
      ...params('agent-a', [['agent-runtime', ['server-management']]]),
      rootPackage: { name: '@dominevo/server', version: '1.1.41' },
    })
    expect(reg.getNodeRootPackage('agent-a')).toEqual({
      name: '@dominevo/server',
      version: '1.1.41',
    })
  })

  it('removeNode drops the root-package identity too', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode({
      ...params('agent-a', [['agent-runtime', ['server-management']]]),
      rootPackage: { name: '@dominevo/server', version: '1.1.40' },
    })
    reg.removeNode('agent-a')
    expect(reg.getNodeRootPackage('agent-a')).toBeNull()
  })

  describe('addon event kinds (planning#855)', () => {
    const kind = {
      kind: 'cooling-off',
      label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
      group: 'addons' as const,
      noise: false,
      payload: { type: 'object' as const, properties: { reason: { type: 'string' as const } } },
    }
    const withKinds = (nodeId: string): RegisterNodeParams => ({
      nodeId,
      addons: [{ addonId: 'matter-broker', capabilities: ['switch'], eventKinds: [kind] }],
    })

    it('lists the kinds a registerNode carried, qualified by the addon id and the node', () => {
      const reg = new HubNodeRegistry()
      reg.registerNode(withKinds('hub/matter'))
      expect(reg.listAddonEventKinds()).toEqual([
        {
          ...kind,
          addonId: 'matter-broker',
          id: 'matter-broker/cooling-off',
          nodeId: 'hub/matter',
        },
      ])
    })

    it('a re-handshake without the addon removes its kinds, and so does removeNode', () => {
      const reg = new HubNodeRegistry()
      reg.registerNode(withKinds('hub/matter'))
      reg.registerNode(params('hub/matter', [['matter-broker', ['switch']]]))
      expect(reg.listAddonEventKinds()).toEqual([])
      reg.registerNode(withKinds('hub/matter'))
      reg.removeNode('hub/matter')
      expect(reg.listAddonEventKinds()).toEqual([])
    })

    it('drops an entry that is not a declaration and keeps the rest', () => {
      const reg = new HubNodeRegistry()
      reg.registerNode({
        nodeId: 'hub/matter',
        addons: [
          {
            addonId: 'matter-broker',
            capabilities: [],
            eventKinds: [kind, { kind: 'Bad Name', label: 'x' }],
          },
        ],
      })
      expect(reg.listAddonEventKinds().map((k) => k.id)).toEqual(['matter-broker/cooling-off'])
    })
  })
})

describe('HubNodeRegistry.registerNode reports what the manifest changed in the native caps (planning#1510)', () => {
  const withNatives = (
    nodeId: string,
    natives: Array<[string, number[]]>,
    addonId = 'reolink',
  ): RegisterNodeParams => ({
    nodeId,
    addons: [{ addonId, capabilities: [] }],
    nativeCaps: natives.map(([capName, deviceIds]) => ({ capName, addonId, deviceIds })),
  })

  it('a first manifest adds every native cap it lists and removes none', () => {
    const reg = new HubNodeRegistry()
    const delta = reg.registerNode(withNatives('hub/reolink', [['ptz', [7, 8]]]))
    expect(delta).toEqual({
      added: [
        { deviceId: 7, capName: 'ptz', addonId: 'reolink' },
        { deviceId: 8, capName: 'ptz', addonId: 'reolink' },
      ],
      removed: [],
    })
  })

  it('a re-register names only the (device, cap) pairs that appeared and the ones that are gone', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(
      withNatives('hub/reolink', [
        ['ptz', [7, 8]],
        ['doorbell', [7]],
      ]),
    )
    const delta = reg.registerNode(
      withNatives('hub/reolink', [
        ['ptz', [7]],
        ['doorbell', [7]],
        ['intercom', [7]],
      ]),
    )
    expect(delta).toEqual({
      added: [{ deviceId: 7, capName: 'intercom', addonId: 'reolink' }],
      removed: [{ deviceId: 8, capName: 'ptz', addonId: 'reolink' }],
    })
  })

  it('an identical manifest, and another node with the same caps, change nothing for this node', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(withNatives('hub/reolink', [['ptz', [7]]]))
    reg.registerNode(withNatives('agent-a/reolink', [['ptz', [9]]]))
    expect(reg.registerNode(withNatives('hub/reolink', [['ptz', [7]]]))).toEqual({
      added: [],
      removed: [],
    })
  })

  it('a cap that changed hands inside the node is one removal and one addition', () => {
    const reg = new HubNodeRegistry()
    reg.registerNode(withNatives('hub/group', [['ptz', [7]]], 'reolink'))
    expect(reg.registerNode(withNatives('hub/group', [['ptz', [7]]], 'onvif'))).toEqual({
      added: [{ deviceId: 7, capName: 'ptz', addonId: 'onvif' }],
      removed: [{ deviceId: 7, capName: 'ptz', addonId: 'reolink' }],
    })
  })
})
