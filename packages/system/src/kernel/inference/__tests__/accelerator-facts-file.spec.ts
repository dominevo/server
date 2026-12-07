/**
 * One node, ONE answer (D1137): the node-default resolver and
 * `platform-probe.getHardware` read the same accelerator facts, merged by
 * `deviceKey`, so an AMD node that opened a WebGPU adapter defaults to WebGPU
 * everywhere and a pool that wrote one runtime's facts first drops nothing.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  enumerateInferenceDevices,
  type AcceleratorCompute,
  type HardwareInfo,
  type IScopedLogger,
} from '@dominevo/types'
import type { PlatformSignals } from '../../hwaccel/hwaccel-resolver.js'
import {
  overlayPublishedFacts,
  publishAcceleratorFacts,
  readPublishedAcceleratorFacts,
  replaceAcceleratorFacts,
} from '../accelerator-facts-file.js'
import {
  createKernelInferenceEngine,
  mapSignalsToInferenceHardware,
} from '../inference-resolver.js'

function fact(deviceKey: string): AcceleratorCompute {
  return {
    deviceKey,
    fullDeviceName: null,
    executionUnits: null,
    clockMHz: null,
    gops: null,
    architecture: null,
    npuName: null,
    tops: null,
    vendor: null,
    webgpuArchitecture: null,
    webgpuDevice: null,
    computeUnits: null,
  }
}

function signals(over: Partial<PlatformSignals> = {}): PlatformSignals {
  return {
    platform: 'linux',
    arch: 'x64',
    hasNvidiaGpu: false,
    hasAmdGpu: false,
    hasIntelGpu: false,
    hasRenderNode: false,
    hasIntelNpu: false,
    coral: null,
    ...over,
  }
}

const BASE: HardwareInfo = {
  platform: 'linux',
  arch: 'x64',
  cpuModel: 'AMD Ryzen 7 7840U',
  cpuCores: 8,
  totalRAM_MB: 16384,
  availableRAM_MB: 8192,
  gpu: null,
  npu: null,
}

/** What the node-default path builds from a resolver result (provider.resolveAutoEngine). */
async function defaultKey(
  facts: readonly AcceleratorCompute[] | null,
): Promise<string | undefined> {
  const engine = createKernelInferenceEngine({ readFacts: () => facts })
  const resolved = mapSignalsToInferenceHardware(signals({ hasAmdGpu: true }), null, facts)
  expect(await engine.resolveHardware()).toBeDefined()
  const hw: HardwareInfo = {
    ...BASE,
    gpu: resolved.gpu === null ? null : { type: 'amd', name: '' },
    ...(resolved.accelerators === undefined ? {} : { accelerators: resolved.accelerators }),
  }
  return enumerateInferenceDevices(hw).find((d) => d.available)?.key
}

const written: string[] = []
afterEach(() => {
  for (const file of written.splice(0)) fs.rmSync(file, { force: true })
})

describe('the resolver carries the facts platform-probe serves', () => {
  it('an AMD node with an opened WebGPU adapter defaults to WebGPU', async () => {
    expect(await defaultKey([fact('onnx:webgpu')])).toBe('onnx:webgpu')
  })

  it('the same node without the adapter defaults to the OpenVINO CPU target', async () => {
    expect(await defaultKey(null)).toBe('openvino:cpu')
    expect(await defaultKey([fact('openvino:gpu')])).toBe('openvino:cpu')
  })

  it('a host with an AMD and an Intel GPU keeps both slots', () => {
    const both = mapSignalsToInferenceHardware(signals({ hasAmdGpu: true, hasIntelGpu: true }))
    expect(both.gpus).toEqual([{ type: 'amd' }, { type: 'intel' }])
    expect(mapSignalsToInferenceHardware(signals({ hasAmdGpu: true })).gpus).toBeUndefined()
  })
})

describe('getHardware merges the published facts, it never replaces the boot list', () => {
  it('a pool that published only OpenVINO facts keeps the boot probe WebGPU adapter', () => {
    const boot: HardwareInfo = { ...BASE, accelerators: [fact('onnx:webgpu')] }
    const merged = overlayPublishedFacts(boot, [fact('openvino:gpu')])
    expect(merged.accelerators?.map((a) => a.deviceKey)).toEqual(['onnx:webgpu', 'openvino:gpu'])
  })

  it('a published row wins over the boot row of the same device', () => {
    const boot: HardwareInfo = { ...BASE, accelerators: [{ ...fact('openvino:gpu'), clockMHz: 1 }] }
    const merged = overlayPublishedFacts(boot, [{ ...fact('openvino:gpu'), clockMHz: 2 }])
    expect(merged.accelerators?.map((a) => a.clockMHz)).toEqual([2])
  })

  it('no published file leaves the hardware as probed', () => {
    const boot: HardwareInfo = { ...BASE, accelerators: [fact('onnx:webgpu')] }
    expect(overlayPublishedFacts(boot, null)).toBe(boot)
  })
})

describe('publishAcceleratorFacts merges into the file by deviceKey', () => {
  it('a second writer keeps the first one rows', () => {
    const file = path.join(os.tmpdir(), `accel-facts-merge-${process.pid}.json`)
    written.push(file)
    expect(publishAcceleratorFacts(file, [fact('onnx:webgpu')])).toBe(true)
    expect(publishAcceleratorFacts(file, [fact('openvino:gpu')])).toBe(true)
    expect(readPublishedAcceleratorFacts(file)?.map((a) => a.deviceKey)).toEqual([
      'onnx:webgpu',
      'openvino:gpu',
    ])
  })

  it('the boot replace keeps a row a pool wrote this boot and drops one from before it', () => {
    const file = path.join(os.tmpdir(), `accel-facts-race-${process.pid}.json`)
    written.push(file)
    publishAcceleratorFacts(file, [fact('onnx:webgpu')])
    // The file was written after the process started: a pool beat the boot probe.
    expect(replaceAcceleratorFacts(file, [fact('openvino:gpu')], Date.now() - 60_000)).toBe(true)
    expect(readPublishedAcceleratorFacts(file)?.map((a) => a.deviceKey)).toEqual([
      'onnx:webgpu',
      'openvino:gpu',
    ])
    // The process started after the file was written: it is the previous boot's.
    expect(replaceAcceleratorFacts(file, [fact('openvino:gpu')], Date.now() + 60_000)).toBe(true)
    expect(readPublishedAcceleratorFacts(file)?.map((a) => a.deviceKey)).toEqual(['openvino:gpu'])
  })

  it('the boot replace drops a stale row from a previous boot; pool publishes merge after it', () => {
    const file = path.join(os.tmpdir(), `accel-facts-replace-${process.pid}.json`)
    written.push(file)
    publishAcceleratorFacts(file, [fact('onnx:webgpu'), fact('openvino:gpu')])
    expect(replaceAcceleratorFacts(file, [fact('openvino:gpu')], Date.now() + 60_000)).toBe(true)
    expect(readPublishedAcceleratorFacts(file)?.map((a) => a.deviceKey)).toEqual(['openvino:gpu'])
    publishAcceleratorFacts(file, [fact('onnx:webgpu')])
    expect(readPublishedAcceleratorFacts(file)?.map((a) => a.deviceKey)).toEqual([
      'onnx:webgpu',
      'openvino:gpu',
    ])
  })
})

describe('a resolver with no facts says so once', () => {
  it('warns once with the file path, then stays quiet', async () => {
    const warn = vi.fn()
    const logger: IScopedLogger = Object.assign(Object.create(null), { warn })
    const engine = createKernelInferenceEngine({ readFacts: () => null, logger })
    await engine.resolveHardware()
    await engine.resolveHardware()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/without accelerator facts/)
  })

  it('does not warn when the facts exist', async () => {
    const warn = vi.fn()
    const logger: IScopedLogger = Object.assign(Object.create(null), { warn })
    await createKernelInferenceEngine({ readFacts: () => [], logger }).resolveHardware()
    expect(warn).not.toHaveBeenCalled()
  })
})
