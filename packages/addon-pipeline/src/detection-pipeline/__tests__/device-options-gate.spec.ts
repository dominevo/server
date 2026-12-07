/**
 * Unit tests for the probe-driven device-option gating in the Runtime Registry.
 *
 * `runtimeDevices(backend, hardware)` returns only the device options valid on
 * this host's hardware:
 *
 *  openvino — `gpu` only on Intel GPU, `npu` only on Intel NPU; `auto`/`cpu`
 *             `auto` beside a dispatchable device, `cpu` only where the CPU target runs; probe null → none).
 *  onnx    — `cuda` only for a usable `nvidia` slot, `coreml` EP only on Apple ANE; `cpu` always
 *             present (probe null → CPU only).
 *  coreml  — `ane` only when Apple ANE present.
 *
 * (Replaces the old `filterDeviceOptionsByHardware` tests; that helper was
 * removed when the offer became registry-driven.)
 */
import { describeNvidia, type NvidiaInfo } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { runtimeDevices } from '../runtimes.js'

const LINUX_X64 = { platform: 'linux', arch: 'x64' } as const
const MAC_ARM = { platform: 'darwin', arch: 'arm64' } as const

describe('runtimeDevices — openvino', () => {
  it('shows AUTO,GPU when Intel iGPU present, no NPU (its CPU runs no pool of its own)', () => {
    expect(
      runtimeDevices('openvino', { npu: null, gpu: { type: 'intel' } }, LINUX_X64).map(
        (o) => o.value,
      ),
    ).toEqual(['auto', 'gpu'])
  })
  it('adds NPU when Intel NPU present', () => {
    expect(
      runtimeDevices(
        'openvino',
        { npu: { type: 'intel-npu' }, gpu: { type: 'intel' } },
        LINUX_X64,
      ).map((o) => o.value),
    ).toEqual(['auto', 'gpu', 'npu'])
  })
  it('probe null → no openvino device (nothing proved)', () => {
    expect(runtimeDevices('openvino', null).map((o) => o.value)).toEqual([])
  })
})

describe('runtimeDevices — onnx', () => {
  it('adds CUDA only for a usable NVIDIA slot (the CUDA execution provider exists)', () => {
    const rtx = { name: 'RTX 2060' }
    const usable = describeNvidia(rtx, ['CUDAExecutionProvider', 'CPUExecutionProvider'])
    const idle = describeNvidia(rtx, ['CPUExecutionProvider'])
    const values = (nvidia: NvidiaInfo | null): readonly string[] =>
      runtimeDevices('onnx', { npu: null, gpu: { type: 'intel' }, nvidia }).map((o) => o.value)
    expect(values(usable)).toContain('cuda')
    expect(values(idle)).not.toContain('cuda')
    expect(values(null)).not.toContain('cuda')
    // A node that predates the slot reports NVIDIA in gpu: never cuda from that.
    expect(
      runtimeDevices('onnx', { npu: null, gpu: { type: 'nvidia' } }).map((o) => o.value),
    ).not.toContain('cuda')
  })
  it('probe null → CPU only', () => {
    expect(runtimeDevices('onnx', null).map((o) => o.value)).toEqual(['cpu'])
  })
})

describe('runtimeDevices — coreml', () => {
  it('adds ANE only when apple-ane present', () => {
    expect(
      runtimeDevices('coreml', { npu: { type: 'apple-ane' }, gpu: { type: 'apple' } }, MAC_ARM).map(
        (o) => o.value,
      ),
    ).toContain('ane')
    expect(
      runtimeDevices('coreml', { npu: null, gpu: { type: 'intel' } }).map((o) => o.value),
    ).not.toContain('ane')
  })
})
