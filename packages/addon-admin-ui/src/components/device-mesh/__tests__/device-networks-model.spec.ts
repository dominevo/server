import type { MeshNetwork } from '@dominevo/ui-library'
import { describe, expect, it } from 'vitest'
import { groupByProvider, providerPillsOf, selectedProvider } from '../device-networks-model'

const net = (rootDeviceId: number, failed = false): MeshNetwork => ({
  rootDeviceId,
  topology: failed ? null : { network: null, readAt: null, nodes: [], links: [] },
  error: failed ? 'boom' : null,
})

const addonOf = new Map([
  [1, 'matter'],
  [2, 'z2m'],
  [3, 'matter'],
])

describe('device networks by provider', () => {
  const groups = groupByProvider([net(1), net(2), net(3, true)], addonOf)

  it('groups networks by the addon that owns the root device, in first-seen order', () => {
    expect(groups.map((g) => [g.addonId, g.networks.length])).toEqual([
      ['matter', 2],
      ['z2m', 1],
    ])
  })

  it('drops a network whose owner is not known yet', () => {
    expect(groupByProvider([net(9)], addonOf)).toEqual([])
  })

  it('names the pills and flags a provider with a failed read', () => {
    const pills = providerPillsOf(groups, new Map([['z2m', 'Zigbee2MQTT']]))
    expect(pills).toEqual([
      { addonId: 'matter', name: 'matter', count: 2, health: 'error' },
      { addonId: 'z2m', name: 'Zigbee2MQTT', count: 1, health: 'ok' },
    ])
  })

  it('opens the requested provider, else the one with the focused node, else the first', () => {
    expect(selectedProvider(groups, 'z2m', null)).toBe('z2m')
    expect(selectedProvider(groups, 'gone', 2)).toBe('z2m')
    expect(selectedProvider(groups, null, null)).toBe('matter')
    expect(selectedProvider([], null, null)).toBeNull()
  })
})
