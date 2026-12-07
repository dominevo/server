/**
 * The compute inventory (D1137) over a matrix of FIXTURE hosts. Nothing here
 * touches the real host: os, filesystem, nvidia-smi and WMI are all injected,
 * so CI on any machine reads the same answer.
 *
 * The rule under test: a unit exists only if its device node is present AND
 * openable in the probing process. A sysfs vendor id, an nvidia-smi answer or a
 * CPU model string describes a unit — it never creates one.
 */
import { describe, expect, it } from 'vitest'
import { hardwareInfoFromInventory } from '@dominevo/types'
import type { ComputeInventory, HardwareInfo, NvidiaProbe } from '@dominevo/types'
import { probeComputeInventory } from '../compute-inventory-probe.js'
import type { ComputeProbeHost } from '../compute-inventory-probe.js'
import type { CoralFs } from '../coral-accelerators.js'
import { probeWindowsHardware } from '../windows-hardware.js'
import type { WindowsHardware } from '../windows-hardware.js'

type NodeState = 'open' | 'locked'

interface UsbStick {
  readonly name: string
  readonly vendor: string
  readonly product: string
  readonly bus: number
  readonly dev: number
}

interface HostFixture {
  readonly platform: 'darwin' | 'linux' | 'win32'
  readonly arch: 'arm64' | 'x64'
  readonly cpu: string
  /** Device nodes in THIS process's view; `locked` exists but does not open. */
  readonly nodes?: Readonly<Record<string, NodeState>>
  /** Text attributes (sysfs); they exist in a container even when its nodes do not. */
  readonly sysfs?: Readonly<Record<string, string>>
  readonly usb?: readonly UsbStick[]
  readonly pciFunctions?: readonly string[]
  readonly apex?: readonly string[]
  readonly smi?: NvidiaProbe | null
  /** Raw PowerShell JSON a Windows host answers with. */
  readonly powershell?: string
}

const NO_WINDOWS: WindowsHardware = { gpu: null, nvidia: null, npu: null, source: 'none' }

function childrenOf(dir: string, paths: readonly string[]): readonly string[] {
  const prefix = dir.endsWith('/') ? dir : `${dir}/`
  const names = new Set<string>()
  for (const p of paths) {
    if (!p.startsWith(prefix)) continue
    const head = p.slice(prefix.length).split('/')[0]
    if (head !== undefined && head !== '') names.add(head)
  }
  return [...names]
}

function coralFsOf(fx: HostFixture): CoralFs {
  const nodes = fx.nodes ?? {}
  const usb = fx.usb ?? []
  const attr = (stick: UsbStick, name: string): string => {
    if (name === 'idVendor') return stick.vendor
    if (name === 'idProduct') return stick.product
    if (name === 'busnum') return String(stick.bus)
    if (name === 'devnum') return String(stick.dev)
    return ''
  }
  const pci = fx.sysfs ?? {}
  return {
    listUsbDevices: () => usb.map((s) => s.name),
    readUsbAttr: (device, name) => {
      const stick = usb.find((s) => s.name === device)
      return stick === undefined ? '' : attr(stick, name)
    },
    listPciDevices: () => fx.pciFunctions ?? [],
    readPciAttr: (device, name) => pci[`/sys/bus/pci/devices/${device}/${name}`] ?? '',
    listApexClass: () => fx.apex ?? [],
    canOpen: (path) => nodes[path] === 'open',
    exists: (path) => nodes[path] !== undefined,
  }
}

function hostOf(fx: HostFixture): ComputeProbeHost {
  const nodes = fx.nodes ?? {}
  const sysfs = fx.sysfs ?? {}
  const all = [...Object.keys(nodes), ...Object.keys(sysfs)]
  return {
    os: { platform: () => fx.platform, arch: () => fx.arch, cpuModel: () => fx.cpu },
    fs: {
      list: (dir) => childrenOf(dir, Object.keys(nodes)),
      read: (path) => sysfs[path] ?? '',
      exists: (path) => nodes[path] !== undefined || all.includes(path),
      canOpen: (path) => nodes[path] === 'open',
    },
    coral: coralFsOf(fx),
    // No libedgetpu anywhere: a delegate must never stand in for a stick.
    delegateHost: { platform: fx.platform, dataDir: '/nowhere', override: undefined },
    nvidiaSmi: async () => fx.smi ?? null,
    windows: async () =>
      fx.powershell === undefined
        ? NO_WINDOWS
        : probeWindowsHardware(async () => fx.powershell ?? ''),
  }
}

async function inventoryOf(fx: HostFixture): Promise<ComputeInventory> {
  return (await probeComputeInventory(hostOf(fx))).inventory
}

const MEMORY = { cpuCores: 8, totalRAM_MB: 16384, availableRAM_MB: 8192 }

function hardwareOf(inventory: ComputeInventory): HardwareInfo {
  return hardwareInfoFromInventory(inventory, MEMORY)
}

interface UnitView {
  readonly id: string
  readonly kind: string
  readonly vendor: string
  readonly model?: string
  readonly openable: boolean
}

function view(inventory: ComputeInventory): readonly UnitView[] {
  return inventory.units.map((u) => ({
    id: u.id,
    kind: u.kind,
    vendor: u.vendor,
    ...(u.model === undefined ? {} : { model: u.model }),
    openable: u.openable,
  }))
}

const INTEL_CORE_ULTRA = 'Intel(R) Core(TM) Ultra 7 155H'
const RENDER_INTEL = {
  nodes: { '/dev/dri/renderD128': 'open' },
  sysfs: { '/sys/class/drm/renderD128/device/vendor': '0x8086' },
} as const

describe('compute inventory — fixture hosts', () => {
  it('Apple Silicon: cpu, the unified GPU and the Neural Engine', async () => {
    const inv = await inventoryOf({ platform: 'darwin', arch: 'arm64', cpu: 'Apple M2 Pro' })
    expect(view(inv)).toEqual([
      { id: 'cpu', kind: 'cpu', vendor: 'apple', model: 'Apple M2 Pro', openable: true },
      { id: 'gpu:apple', kind: 'gpu', vendor: 'apple', model: 'Apple Silicon GPU', openable: true },
      {
        id: 'npu:apple-ane',
        kind: 'npu',
        vendor: 'apple',
        model: 'Apple Neural Engine',
        openable: true,
      },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toEqual({ type: 'apple', name: 'Apple Silicon GPU' })
    expect(hw.npu).toEqual({ type: 'apple-ane' })
    expect(hw.coral).toBeNull()
    expect(hw.nvidia).toBeUndefined()
  })

  it('Intel Mac: the CPU and nothing else (no ANE, no GPU slot)', async () => {
    const inv = await inventoryOf({
      platform: 'darwin',
      arch: 'x64',
      cpu: 'Intel(R) Core(TM) i7-9750H',
    })
    expect(view(inv)).toEqual([
      {
        id: 'cpu',
        kind: 'cpu',
        vendor: 'intel',
        model: 'Intel(R) Core(TM) i7-9750H',
        openable: true,
      },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toBeNull()
    expect(hw.npu).toBeNull()
  })

  it('Intel iGPU + NPU: both nodes open, both named by sysfs', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: INTEL_CORE_ULTRA,
      nodes: { ...RENDER_INTEL.nodes, '/dev/accel/accel0': 'open' },
      sysfs: { ...RENDER_INTEL.sysfs, '/sys/class/accel/accel0/device/vendor': '0x8086' },
    })
    expect(view(inv)).toEqual([
      { id: 'cpu', kind: 'cpu', vendor: 'intel', model: INTEL_CORE_ULTRA, openable: true },
      {
        id: 'gpu:renderD128',
        kind: 'gpu',
        vendor: 'intel',
        model: 'Intel iGPU (renderD128)',
        openable: true,
      },
      {
        id: 'npu:accel0',
        kind: 'npu',
        vendor: 'intel',
        model: 'Intel AI Boost NPU',
        openable: true,
      },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toEqual({ type: 'intel', name: 'Intel iGPU (renderD128)' })
    expect(hw.npu).toEqual({ type: 'intel-npu', name: 'Intel AI Boost NPU' })
  })

  it('Intel iGPU in a container without /dev/dri: sysfs names it, no node proves it, so no unit', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: INTEL_CORE_ULTRA,
      // The host's sysfs is visible; the device nodes were never passed in.
      sysfs: {
        ...RENDER_INTEL.sysfs,
        '/sys/class/accel/accel0/device/vendor': '0x8086',
      },
    })
    expect(view(inv)).toEqual([
      { id: 'cpu', kind: 'cpu', vendor: 'intel', model: INTEL_CORE_ULTRA, openable: true },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toBeNull()
    expect(hw.npu).toBeNull()
  })

  it('a render node that exists but does not open is not a unit', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) N100',
      nodes: { '/dev/dri/renderD128': 'locked' },
      sysfs: RENDER_INTEL.sysfs,
    })
    expect(inv.units.map((u) => u.kind)).toEqual(['cpu'])
  })

  it('an accel node that exists but does not open is not an NPU', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: INTEL_CORE_ULTRA,
      nodes: { '/dev/accel/accel0': 'locked' },
      sysfs: { '/sys/class/accel/accel0/device/vendor': '0x8086' },
    })
    expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
  })

  it('AMD iGPU (Phoenix): the Radeon 760M and the XDNA1 NPU', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: 'AMD Ryzen 7 7840U w/ Radeon 780M Graphics',
      nodes: { '/dev/dri/renderD128': 'open', '/dev/accel/accel0': 'open' },
      sysfs: {
        '/sys/class/drm/renderD128/device/vendor': '0x1002',
        '/sys/class/drm/renderD128/device/device': '0x15bf',
        '/sys/class/accel/accel0/device/vendor': '0x1022',
        '/sys/class/accel/accel0/device/device': '0x1502',
      },
    })
    expect(view(inv)).toEqual([
      {
        id: 'cpu',
        kind: 'cpu',
        vendor: 'amd',
        model: 'AMD Ryzen 7 7840U w/ Radeon 780M Graphics',
        openable: true,
      },
      {
        id: 'gpu:renderD128',
        kind: 'gpu',
        vendor: 'amd',
        model: 'AMD Radeon 760M (gfx1103)',
        openable: true,
      },
      { id: 'npu:accel0', kind: 'npu', vendor: 'amd', model: 'AMD XDNA1 NPU', openable: true },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toEqual({ type: 'amd', name: 'AMD Radeon 760M (gfx1103)' })
    expect(hw.npu).toEqual({ type: 'amd-xdna', name: 'AMD XDNA1 NPU', generation: 'xdna1' })
  })

  it('N100: an iGPU and no NPU', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) N100',
      ...RENDER_INTEL,
    })
    expect(inv.units.map((u) => u.id)).toEqual(['cpu', 'gpu:renderD128'])
    expect(hardwareOf(inv).npu).toBeNull()
  })

  it('an accel node on a non-Intel, non-AMD host names no NPU', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Genuine Other CPU',
      nodes: { '/dev/accel/accel0': 'open' },
      sysfs: { '/sys/class/accel/accel0/device/vendor': '0x1234' },
    })
    expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
  })

  describe('NVIDIA', () => {
    const SMI: NvidiaProbe = { name: 'NVIDIA GeForce RTX 2060', memoryMB: 6144 }
    const base = {
      platform: 'linux',
      arch: 'x64',
      cpu: INTEL_CORE_ULTRA,
      smi: SMI,
    } as const

    it('with an openable /dev/nvidia0: a unit, described by nvidia-smi, in its own slot', async () => {
      const inv = await inventoryOf({
        ...base,
        nodes: { ...RENDER_INTEL.nodes, '/dev/nvidia0': 'open', '/dev/nvidiactl': 'open' },
        sysfs: RENDER_INTEL.sysfs,
      })
      expect(view(inv)).toEqual([
        { id: 'cpu', kind: 'cpu', vendor: 'intel', model: INTEL_CORE_ULTRA, openable: true },
        {
          id: 'gpu:renderD128',
          kind: 'gpu',
          vendor: 'intel',
          model: 'Intel iGPU (renderD128)',
          openable: true,
        },
        {
          id: 'gpu:nvidia0',
          kind: 'gpu',
          vendor: 'nvidia',
          model: 'NVIDIA GeForce RTX 2060',
          openable: true,
        },
      ])
      const hw = hardwareOf(inv)
      expect(hw.gpu?.type).toBe('intel')
      expect(hw.nvidia).toEqual({
        type: 'nvidia',
        name: 'NVIDIA GeForce RTX 2060',
        memoryMB: 6144,
        usable: false,
        reason: 'no-cuda-execution-provider',
      })
    })

    it('nvidia-smi answers but /dev/nvidia0 does not open: a name, not a unit', async () => {
      const inv = await inventoryOf({ ...base, nodes: { '/dev/nvidia0': 'locked' } })
      expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
      expect(hardwareOf(inv).nvidia).toBeUndefined()
    })

    it('nvidia-smi answers but there is no /dev/nvidia0 at all: no unit', async () => {
      const inv = await inventoryOf(base)
      expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
    })

    it('an NVIDIA render node alone proves a card', async () => {
      const inv = await inventoryOf({
        ...base,
        nodes: { '/dev/dri/renderD129': 'open' },
        sysfs: { '/sys/class/drm/renderD129/device/vendor': '0x10de' },
      })
      expect(inv.units.map((u) => u.id)).toEqual(['cpu', 'gpu:renderD129'])
      expect(hardwareOf(inv).nvidia?.name).toBe('NVIDIA GeForce RTX 2060')
    })
  })

  describe('NVIDIA beside an Intel iGPU, and a node the process user cannot open', () => {
    const SMI: NvidiaProbe = { name: 'NVIDIA GeForce GTX 1650', memoryMB: 4096 }

    it('an NVIDIA render node and an Intel one are both units; the iGPU fills gpu, the card its own slot', async () => {
      const inv = await inventoryOf({
        platform: 'linux',
        arch: 'x64',
        cpu: INTEL_CORE_ULTRA,
        smi: SMI,
        nodes: { '/dev/dri/renderD128': 'open', '/dev/dri/renderD129': 'open' },
        sysfs: {
          '/sys/class/drm/renderD128/device/vendor': '0x8086',
          '/sys/class/drm/renderD129/device/vendor': '0x10de',
        },
      })
      expect(view(inv).filter((u) => u.kind === 'gpu')).toEqual([
        {
          id: 'gpu:renderD128',
          kind: 'gpu',
          vendor: 'intel',
          model: 'Intel iGPU (renderD128)',
          openable: true,
        },
        {
          id: 'gpu:renderD129',
          kind: 'gpu',
          vendor: 'nvidia',
          model: 'NVIDIA GeForce GTX 1650',
          openable: true,
        },
      ])
      const hw = hardwareOf(inv)
      expect(hw.gpu?.type).toBe('intel')
      expect(hw.nvidia?.name).toBe('NVIDIA GeForce GTX 1650')
    })

    it('a render node refused to the process user is not a unit, and the probe names it', async () => {
      const result = await probeComputeInventory(
        hostOf({
          platform: 'linux',
          arch: 'x64',
          cpu: 'Intel(R) N100',
          nodes: { '/dev/dri/renderD128': 'locked', '/dev/accel/accel0': 'locked' },
          sysfs: RENDER_INTEL.sysfs,
        }),
      )
      expect(result.inventory.units.map((u) => u.id)).toEqual(['cpu'])
      expect(result.refused).toEqual(['/dev/dri/renderD128', '/dev/accel/accel0'])
    })

    it('a node that is simply absent is not reported as refused', async () => {
      const result = await probeComputeInventory(
        hostOf({ platform: 'linux', arch: 'x64', cpu: 'Intel(R) N100', sysfs: RENDER_INTEL.sysfs }),
      )
      expect(result.refused).toEqual([])
    })
  })

  describe('WSL2', () => {
    const base = { platform: 'linux', arch: 'x64', cpu: 'AMD Ryzen 9 5900X' } as const
    const SMI: NvidiaProbe = { name: 'NVIDIA GeForce RTX 3080', memoryMB: 10240 }

    it('/dev/dxg opens and nvidia-smi answers: an NVIDIA unit with that evidence', async () => {
      const inv = await inventoryOf({ ...base, smi: SMI, nodes: { '/dev/dxg': 'open' } })
      expect(inv.units.find((u) => u.id === 'gpu:dxg')).toMatchObject({
        kind: 'gpu',
        vendor: 'nvidia',
        model: 'NVIDIA GeForce RTX 3080',
        memoryMB: 10240,
        openable: true,
        evidence: 'wsl2 /dev/dxg + nvidia-smi',
      })
      expect(hardwareOf(inv).nvidia?.name).toBe('NVIDIA GeForce RTX 3080')
    })

    it('/dev/dxg without nvidia-smi names no vendor: no unit', async () => {
      const inv = await inventoryOf({ ...base, nodes: { '/dev/dxg': 'open' } })
      expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
    })

    it('nvidia-smi without /dev/dxg: no unit', async () => {
      const inv = await inventoryOf({ ...base, smi: SMI })
      expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
    })

    it('/dev/dxg present but not openable: no unit', async () => {
      const inv = await inventoryOf({ ...base, smi: SMI, nodes: { '/dev/dxg': 'locked' } })
      expect(inv.units.map((u) => u.id)).toEqual(['cpu'])
    })
  })

  describe('Coral', () => {
    const base = { platform: 'linux', arch: 'x64', cpu: 'Intel(R) N100' } as const
    const stick: UsbStick = { name: '2-4', vendor: '1a6e', product: '089a', bus: 2, dev: 5 }
    const USB_NODE = '/dev/bus/usb/002/005'

    it('USB, node opens: one usable unit', async () => {
      const inv = await inventoryOf({ ...base, usb: [stick], nodes: { [USB_NODE]: 'open' } })
      expect(view(inv).filter((u) => u.kind === 'tpu')).toEqual([
        { id: 'tpu:usb:0', kind: 'tpu', vendor: 'google', model: 'Coral Edge TPU', openable: true },
      ])
      expect(hardwareOf(inv).coral).toEqual({
        type: 'coral-edgetpu',
        units: [{ bus: 'usb', count: 1 }],
      })
    })

    it('USB listed by the host but its node was never passed in: absent', async () => {
      const inv = await inventoryOf({ ...base, usb: [stick] })
      expect(inv.units.map((u) => u.kind)).toEqual(['cpu'])
      expect(hardwareOf(inv).coral).toBeNull()
    })

    it('USB, node present but refused: present, not openable, with its reason', async () => {
      const inv = await inventoryOf({ ...base, usb: [stick], nodes: { [USB_NODE]: 'locked' } })
      const tpu = inv.units.filter((u) => u.kind === 'tpu')
      expect(tpu).toHaveLength(1)
      expect(tpu[0]).toMatchObject({ openable: false, unavailableReason: 'device-not-accessible' })
      expect(hardwareOf(inv).coral).toEqual({
        type: 'coral-edgetpu',
        units: [],
        unavailable: [{ bus: 'usb', count: 1, reason: 'device-not-accessible' }],
      })
    })

    it('no Coral on the bus: absent', async () => {
      const inv = await inventoryOf({
        ...base,
        usb: [{ ...stick, vendor: '046d', product: 'c52b' }],
      })
      expect(inv.units.map((u) => u.kind)).toEqual(['cpu'])
    })

    it('PCIe, /dev/apex_0 opens: one usable unit', async () => {
      const inv = await inventoryOf({
        ...base,
        apex: ['apex_0'],
        pciFunctions: ['0000:03:00.0'],
        sysfs: {
          '/sys/bus/pci/devices/0000:03:00.0/vendor': '0x1ac1',
          '/sys/bus/pci/devices/0000:03:00.0/device': '0x089a',
        },
        nodes: { '/dev/apex_0': 'open' },
      })
      expect(view(inv).filter((u) => u.kind === 'tpu')).toEqual([
        { id: 'tpu:pci:0', kind: 'tpu', vendor: 'google', model: 'Coral Edge TPU', openable: true },
      ])
      expect(hardwareOf(inv).coral).toEqual({
        type: 'coral-edgetpu',
        units: [{ bus: 'pci', count: 1 }],
      })
    })

    it('PCIe function without a bound driver: present, not openable, driver-missing', async () => {
      const inv = await inventoryOf({
        ...base,
        pciFunctions: ['0000:03:00.0'],
        sysfs: {
          '/sys/bus/pci/devices/0000:03:00.0/vendor': '0x1ac1',
          '/sys/bus/pci/devices/0000:03:00.0/device': '0x089a',
        },
      })
      expect(hardwareOf(inv).coral).toEqual({
        type: 'coral-edgetpu',
        units: [],
        unavailable: [{ bus: 'pci', count: 1, reason: 'driver-missing' }],
      })
    })

    it('PCIe, /dev/apex_0 refused: present, not openable', async () => {
      const inv = await inventoryOf({
        ...base,
        apex: ['apex_0'],
        nodes: { '/dev/apex_0': 'locked' },
      })
      expect(inv.units.find((u) => u.kind === 'tpu')).toMatchObject({
        bus: 'pci',
        openable: false,
        unavailableReason: 'device-not-accessible',
      })
    })

    it('PCIe, apex bound but no /dev/apex_0 in this view: absent', async () => {
      const inv = await inventoryOf({ ...base, apex: ['apex_0'] })
      expect(inv.units.map((u) => u.kind)).toEqual(['cpu'])
    })
  })

  it('bare x64: the CPU alone, vendor read from the model', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) Xeon(R) E-2236',
    })
    expect(view(inv)).toEqual([
      { id: 'cpu', kind: 'cpu', vendor: 'intel', model: 'Intel(R) Xeon(R) E-2236', openable: true },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toBeNull()
    expect(hw.npu).toBeNull()
    expect(hw.coral).toBeNull()
    expect(hw.cpuModel).toBe('Intel(R) Xeon(R) E-2236')
  })

  it('an Intel CPU name never creates an NPU (no accel node)', async () => {
    const inv = await inventoryOf({ platform: 'linux', arch: 'x64', cpu: INTEL_CORE_ULTRA })
    expect(inv.units.map((u) => u.kind)).toEqual(['cpu'])
  })

  it('linux arm64: the CPU, vendor unknown, no x64-only NPU', async () => {
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'arm64',
      cpu: 'Cortex-A76',
      nodes: { '/dev/accel/accel0': 'open' },
      sysfs: { '/sys/class/accel/accel0/device/vendor': '0x8086' },
    })
    expect(view(inv)).toEqual([
      { id: 'cpu', kind: 'cpu', vendor: 'unknown', model: 'Cortex-A76', openable: true },
    ])
    expect(hardwareOf(inv).arch).toBe('arm64')
  })

  it('Windows with an NVIDIA card and an Intel iGPU: WMI names both, the card has its own slot', async () => {
    const inv = await inventoryOf({
      platform: 'win32',
      arch: 'x64',
      cpu: 'Intel(R) Core(TM) i7-12700',
      smi: { name: 'NVIDIA GeForce RTX 3060', memoryMB: 12288 },
      powershell: JSON.stringify({
        gpu: [
          { Name: 'Intel(R) UHD Graphics 770', PNPDeviceID: 'PCI\\VEN_8086&DEV_4690\\3&11583659' },
          { Name: 'NVIDIA GeForce RTX 3060', PNPDeviceID: 'PCI\\VEN_10DE&DEV_2503\\4&2A' },
        ],
        npu: [],
      }),
    })
    expect(view(inv)).toEqual([
      {
        id: 'cpu',
        kind: 'cpu',
        vendor: 'intel',
        model: 'Intel(R) Core(TM) i7-12700',
        openable: true,
      },
      {
        id: 'gpu:win:intel',
        kind: 'gpu',
        vendor: 'intel',
        model: 'Intel(R) UHD Graphics 770',
        openable: true,
      },
      {
        id: 'gpu:win:nvidia',
        kind: 'gpu',
        vendor: 'nvidia',
        model: 'NVIDIA GeForce RTX 3060',
        openable: true,
      },
    ])
    const hw = hardwareOf(inv)
    expect(hw.gpu).toEqual({ type: 'intel', name: 'Intel(R) UHD Graphics 770' })
    expect(hw.nvidia).toEqual({
      type: 'nvidia',
      name: 'NVIDIA GeForce RTX 3060',
      memoryMB: 12288,
      usable: false,
      reason: 'no-cuda-execution-provider',
    })
  })

  it('Windows whose probe cannot run is a CPU node', async () => {
    const inv = await inventoryOf({ platform: 'win32', arch: 'x64', cpu: 'AMD Ryzen 5 5600' })
    expect(inv.units.map((u) => u.kind)).toEqual(['cpu'])
  })

  it('the inventory validates against its own schema', async () => {
    const { computeInventorySchema } = await import('@dominevo/types')
    const inv = await inventoryOf({
      platform: 'linux',
      arch: 'x64',
      cpu: INTEL_CORE_ULTRA,
      ...RENDER_INTEL,
    })
    expect(computeInventorySchema.parse(inv)).toEqual(inv)
  })
})
