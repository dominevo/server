import type { TopologyNode } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  defaultExpandedNodeIds,
  formatMemoryTotal,
  formatNodeUptime,
  formatPercent,
  nodeResources,
  orderNodes,
} from '../home-nodes-model'

function node(over: Partial<TopologyNode> & { id: string }): TopologyNode {
  return {
    name: over.id,
    hostname: over.id,
    platform: 'linux',
    arch: 'x64',
    cpuModel: null,
    cpuCores: 4,
    memoryMB: 1000,
    engines: [],
    isHub: false,
    isOnline: true,
    cpuPercent: 50,
    memoryPercent: 40,
    uptime: 0,
    lastSeen: '',
    localIps: [],
    addons: [],
    processes: [],
    categories: [],
    rootPackage: null,
    ...over,
  }
}

const proc = (cpuPercent: number, memoryRss: number) => ({
  pid: 1,
  name: 'p',
  state: 'running',
  cpuPercent,
  memoryRss,
  uptimeSeconds: 1,
  services: [],
})

describe('defaultExpandedNodeIds', () => {
  it('a single node starts expanded', () => {
    expect([...defaultExpandedNodeIds([node({ id: 'solo', isHub: true })])]).toEqual(['solo'])
  })

  it('hub plus agents: only the hub is expanded', () => {
    const ids = defaultExpandedNodeIds([
      node({ id: 'a1' }),
      node({ id: 'hub', isHub: true }),
      node({ id: 'a2' }),
    ])
    expect([...ids]).toEqual(['hub'])
  })

  it('no nodes: nothing expanded', () => {
    expect(defaultExpandedNodeIds([]).size).toBe(0)
  })
})

describe('nodeResources: the Dominevo / system split', () => {
  it('Dominevo is the process sum (CPU per core, RSS against memoryMB), system is the rest', () => {
    const r = nodeResources(
      node({
        id: 'n',
        cpuPercent: 50,
        memoryPercent: 40,
        processes: [proc(100, 100 * 1024 * 1024), proc(60, 100 * 1024 * 1024)],
      }),
    )
    // 160 per-core % over 4 cores = 40% of the machine.
    expect(r.cpu).toEqual({ total: 50, dominevo: 40, system: 10 })
    // 200 MB of 1000 MB = 20%.
    expect(r.memory).toEqual({ total: 40, dominevo: 20, system: 20 })
  })

  it('a null cpu or memory is unknown, never 0', () => {
    const r = nodeResources(
      node({
        id: 'n',
        cpuPercent: null as unknown as number, // ui-check-ok: topology rows can arrive without a measurement
        memoryPercent: null,
        processes: [proc(10, 1024)],
      }),
    )
    expect(r.cpu.total).toBeNull()
    expect(r.cpu.system).toBeNull()
    expect(r.memory.total).toBeNull()
    expect(r.memory.system).toBeNull()
    expect(formatPercent(r.cpu.total)).toBe('—')
    expect(formatPercent(r.memory.system)).toBe('—')
  })

  it('an online node with no process list has an unknown Dominevo share', () => {
    const r = nodeResources(node({ id: 'n', processes: [] }))
    expect(r.cpu).toEqual({ total: 50, dominevo: null, system: null })
    expect(r.memory.dominevo).toBeNull()
  })

  it('the Dominevo share never exceeds the total', () => {
    const r = nodeResources(node({ id: 'n', cpuPercent: 20, processes: [proc(400, 1)] }))
    expect(r.cpu).toEqual({ total: 20, dominevo: 20, system: 0 })
  })

  it('an offline node reports nothing, not zeros', () => {
    const r = nodeResources(node({ id: 'n', isOnline: false, cpuPercent: 0, memoryPercent: 0 }))
    expect(r.cpu.total).toBeNull()
    expect(r.memory.total).toBeNull()
  })
})

describe('node facts', () => {
  it('uptime and total RAM read "—" when unknown, never 0', () => {
    expect(formatNodeUptime(node({ id: 'n', uptime: 4 * 86_400_000 + 3 * 3_600_000 }))).toBe(
      '4d 3h 0m',
    )
    expect(formatNodeUptime(node({ id: 'n', isOnline: false }))).toBe('—')
    expect(formatMemoryTotal(16_000)).toBe('15.6 GB')
    expect(formatMemoryTotal(0)).toBe('—')
    expect(formatMemoryTotal(null)).toBe('—')
  })
})

describe('orderNodes', () => {
  it('hub first, online agents next, offline last', () => {
    const order = orderNodes([
      node({ id: 'off', isOnline: false }),
      node({ id: 'b' }),
      node({ id: 'hub', isHub: true }),
      node({ id: 'a' }),
    ]).map((n) => n.id)
    expect(order).toEqual(['hub', 'a', 'b', 'off'])
  })
})
