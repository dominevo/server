import type { HardwareInfo, NodeInferenceDevices } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { readAcceleratorReport, type AcceleratorReportPorts } from '../accelerator-report.js'

const HARDWARE: HardwareInfo = {
  platform: 'linux',
  arch: 'x64',
  cpuModel: 'Intel(R) Core(TM) Ultra 7 265K',
  cpuCores: 20,
  totalRAM_MB: 64000,
  availableRAM_MB: 30000,
  gpu: { type: 'intel', name: 'Arc' },
  npu: { type: 'intel-npu' },
}

const device = (key: string, over: object = {}) => ({
  key,
  backend: key.split(':')[0] ?? key,
  device: key.split(':')[1] ?? 'cpu',
  format: 'onnx' as const,
  weight: 1,
  maxSessions: 1,
  available: true,
  presence: 'present' as const,
  enabled: true,
  exclusion: null,
  defaultModelId: 'yolov9m-320-int8',
  ...over,
})

function devices(over: Partial<NodeInferenceDevices> = {}): NodeInferenceDevices {
  return {
    nodeId: 'hub',
    reachable: true,
    devices: [device('openvino:npu'), device('cpu', { enabled: false })],
    ...over,
  }
}

function ports(over: Partial<AcceleratorReportPorts> = {}): AcceleratorReportPorts {
  return {
    listNodes: async () => [
      { id: 'hub', isOnline: true },
      { id: 'agent-off', isOnline: false },
      { id: 'agent-blind', isOnline: true },
    ],
    readHardware: async (id) => {
      if (id === 'hub') return HARDWARE
      throw new Error('probe timed out reaching 10.0.0.7')
    },
    readDevices: async (id) =>
      id === 'hub' ? devices() : devices({ reachable: false, devices: [] }),
    logFailure: () => {},
    ...over,
  }
}

describe('readAcceleratorReport', () => {
  it('reports the hardware class, devices and the benchmark presence per node', async () => {
    const out = await readAcceleratorReport(ports())
    const hub = out.nodes?.find((n) => n.nodeId === 'hub')
    expect(hub?.hardwareClass).toBe('intel-core-ultra')
    expect(hub?.devices?.map((d) => [d.key, d.acceleratorKind, d.benchmark?.state])).toEqual([
      ['openvino:npu', 'intel-npu', 'measured'],
      ['cpu', 'x86-cpu', 'measured'],
    ])
  })

  it('an offline node is unknown, and is never probed', async () => {
    const readHardware = vi.fn(async (_id: string) => HARDWARE)
    const out = await readAcceleratorReport(ports({ readHardware }))
    const off = out.nodes?.find((n) => n.nodeId === 'agent-off')
    expect(off).toMatchObject({ online: false, devices: null, unavailable: { node: 'offline' } })
    expect(readHardware.mock.calls.map((c) => c[0])).not.toContain('agent-off')
  })

  it('a node that could not be read is null with a fixed code, never "no accelerator"; the text goes to the log', async () => {
    const logFailure = vi.fn()
    const out = await readAcceleratorReport(ports({ logFailure }))
    const blind = out.nodes?.find((n) => n.nodeId === 'agent-blind')
    expect(blind?.devices).toBeNull()
    expect(blind?.hardwareClass).toBeNull()
    expect(blind?.unavailable).toEqual({ hardware: 'timeout', devices: 'unavailable' })
    expect(JSON.stringify(out)).not.toContain('10.0.0.7')
    expect(logFailure).toHaveBeenCalledWith('hardware', 'agent-blind', expect.any(Error))
  })

  it('a node list that could not be read is null, not an empty list', async () => {
    const out = await readAcceleratorReport(
      ports({
        listNodes: async () => {
          throw new Error('boom')
        },
      }),
    )
    expect(out.nodes).toBeNull()
    expect(out.unavailable['nodes']).toBe('failed')
  })

  it('cuts the node list at 30 and says by how many', async () => {
    const many = Array.from({ length: 33 }, (_, i) => ({ id: `n${i}`, isOnline: false }))
    const out = await readAcceleratorReport(ports({ listNodes: async () => many }))
    expect(out.nodes).toHaveLength(30)
    expect(out.nodesTruncated).toBe(3)
  })

  it('devices without a readable hardware class are listed without a kind or a benchmark', async () => {
    const out = await readAcceleratorReport(
      ports({
        readHardware: async () => {
          throw new Error('nope')
        },
        readDevices: async () => devices(),
      }),
    )
    const hub = out.nodes?.find((n) => n.nodeId === 'hub')
    expect(hub?.devices?.every((d) => d.acceleratorKind === null && d.benchmark === null)).toBe(
      true,
    )
    expect(hub?.unavailable).toEqual({ hardware: 'failed' })
  })
})
