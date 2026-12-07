import { describe, expect, it } from 'vitest'
import { classifyLinuxGpuSignals, type GpuProbeFs } from '../hwaccel-resolver.js'

interface View {
  readonly dev?: readonly string[]
  readonly openable?: readonly string[]
  readonly sysfs?: Readonly<Record<string, string>>
}

/** A container view: `/dev` entries as given, sysfs always shows the host. */
function fsOf(view: View): GpuProbeFs {
  const dev = view.dev ?? []
  return {
    list: (dir) => dev.filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)),
    read: (path) => view.sysfs?.[path] ?? '',
    canOpen: (path) => (view.openable ?? dev).includes(path),
  }
}

const HOST_SYSFS = {
  '/sys/class/drm/renderD128/device/vendor': '0x8086',
  '/sys/class/drm/card0/device/vendor': '0x8086',
}

describe('GPU / NPU presence is an openable device node, never a sysfs vendor id', () => {
  it('Intel iGPU in the host sysfs but /dev/dri not passed → no GPU at all', () => {
    expect(classifyLinuxGpuSignals(fsOf({ sysfs: HOST_SYSFS }))).toEqual({
      hasNvidiaGpu: false,
      hasAmdGpu: false,
      hasIntelGpu: false,
      hasRenderNode: false,
      hasIntelNpu: false,
    })
  })

  it('AMD iGPU in the host sysfs, no render node passed → no AMD GPU (no WebGPU)', () => {
    const hw = classifyLinuxGpuSignals(
      fsOf({ sysfs: { '/sys/class/drm/renderD128/device/vendor': '0x1002' } }),
    )
    expect(hw.hasAmdGpu).toBe(false)
  })

  it('a passed, openable render node classifies by its vendor', () => {
    const hw = classifyLinuxGpuSignals(fsOf({ dev: ['/dev/dri/renderD128'], sysfs: HOST_SYSFS }))
    expect(hw).toMatchObject({ hasIntelGpu: true, hasRenderNode: true, hasAmdGpu: false })
  })

  it('a render node that exists but cannot be opened is not presence', () => {
    const hw = classifyLinuxGpuSignals(
      fsOf({ dev: ['/dev/dri/renderD128'], openable: [], sysfs: HOST_SYSFS }),
    )
    expect(hw).toMatchObject({ hasIntelGpu: false, hasRenderNode: false })
  })

  it('any openable /dev/nvidia<N> is an NVIDIA GPU, /dev/nvidia1 alone included', () => {
    expect(classifyLinuxGpuSignals(fsOf({ dev: ['/dev/nvidia1'] })).hasNvidiaGpu).toBe(true)
    expect(classifyLinuxGpuSignals(fsOf({ dev: ['/dev/nvidiactl', '/dev/nvidia-uvm'] })).hasNvidiaGpu).toBe(
      false,
    )
    expect(
      classifyLinuxGpuSignals(fsOf({ dev: ['/dev/nvidia1'], openable: [] })).hasNvidiaGpu,
    ).toBe(false)
  })

  it('NVIDIA needs an openable /dev/nvidia<N>; an Intel NPU needs an openable accel node', () => {
    expect(classifyLinuxGpuSignals(fsOf({})).hasNvidiaGpu).toBe(false)
    expect(classifyLinuxGpuSignals(fsOf({ dev: ['/dev/nvidia0'] })).hasNvidiaGpu).toBe(true)
    expect(classifyLinuxGpuSignals(fsOf({})).hasIntelNpu).toBe(false)
    expect(classifyLinuxGpuSignals(fsOf({ dev: ['/dev/accel/accel0'] })).hasIntelNpu).toBe(true)
  })
})
