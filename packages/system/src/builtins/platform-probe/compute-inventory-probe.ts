/**
 * The ONE probe that builds a node's compute inventory (D1137).
 *
 * Rule: a unit exists only if its device node is present AND openable in this
 * process. A name, a sysfs vendor id or a CPU model string may DESCRIBE a unit
 * — never create one. Every host access goes through {@link ComputeProbeHost},
 * so the whole matrix of host shapes is testable without a real host.
 *
 * The vendor detectors (`intel-accelerators`, `amd-accelerators`, `intel-npu`,
 * `amd-npu`, `coral-accelerators`, `windows-hardware`) still classify; this
 * file feeds them only the nodes this process can open and turns what they
 * answer into units.
 */
import type {
  ComputeInventory,
  ComputeUnit,
  ComputeVendor,
  CoralInfo,
  NvidiaProbe,
} from '@dominevo/types'
import { classifyAmdAccelerators } from './amd-accelerators.js'
import { classifyAmdNpu } from './amd-npu.js'
import type { CoralDetection, CoralFs, EdgetpuDelegateHost } from './coral-accelerators.js'
import { detectCoralAccelerator } from './coral-accelerators.js'
import { classifyIntelAccelerators } from './intel-accelerators.js'
import { classifyIntelNpu } from './intel-npu.js'
import type { WindowsHardware } from './windows-hardware.js'

type HostPlatform = ComputeInventory['platform']
type HostArch = ComputeInventory['arch']

/** The os facts the probe needs. */
export interface ComputeOsView {
  platform(): HostPlatform
  arch(): HostArch
  cpuModel(): string
}

/** The filesystem as THIS process sees it. */
export interface ComputeFsView {
  /** Entry names of a directory; `[]` when it cannot be read. */
  list(dir: string): readonly string[]
  /** A trimmed text attribute (a sysfs file); `''` when unreadable. */
  read(path: string): string
  /** Whether a path exists in this view. */
  exists(path: string): boolean
  /** Whether the node exists in this view AND opens read/write. */
  canOpen(path: string): boolean
}

/** Every host access of the probe. */
export interface ComputeProbeHost {
  readonly os: ComputeOsView
  readonly fs: ComputeFsView
  /** The Coral Edge TPU seam (USB ids, apex class, usbfs nodes). */
  readonly coral: CoralFs
  /** The libedgetpu lookup host; absent = the process's own. */
  readonly delegateHost?: EdgetpuDelegateHost
  /** NVIDIA's tool: the model and VRAM that DESCRIBE a unit. `null` when absent or failing. */
  nvidiaSmi(): Promise<NvidiaProbe | null>
  /** Windows WMI answer; never throws. */
  windows(): Promise<WindowsHardware>
}

export interface ComputeProbeResult {
  /** Device nodes that exist in this view but do not open: named, never silently dropped. */
  readonly refused: readonly string[]
  readonly inventory: ComputeInventory
  /** The Coral evidence, for the boot log and the re-probe. */
  readonly coral: CoralDetection
}

const RENDER_NODE_NAME = /^renderD\d+$/
const ACCEL_NODE_NAME = /^accel\d+$/
const WSL_GPU_NODE = '/dev/dxg'
const NVIDIA_NODE_NAME = /^nvidia\d+$/

const PCI_VENDOR_NVIDIA = '0x10de'
const PCI_VENDOR_INTEL = '0x8086'
const PCI_VENDOR_AMD_GPU = '0x1002'
const PCI_VENDOR_AMD_NPU = '0x1022'

/** The CPU's vendor, from its model string — descriptive only. */
export function cpuVendorOf(model: string): ComputeVendor {
  if (/intel/i.test(model)) return 'intel'
  if (/amd|ryzen|epyc/i.test(model)) return 'amd'
  if (/apple/i.test(model)) return 'apple'
  return 'unknown'
}

function cpuUnit(host: ComputeProbeHost): ComputeUnit {
  const model = host.os.cpuModel()
  return {
    id: 'cpu',
    kind: 'cpu',
    vendor: cpuVendorOf(model),
    model,
    arch: host.os.arch(),
    openable: true,
    evidence: 'os.cpus()',
  }
}

/** The usable and present-but-unusable Coral units a classifier answer expands to. */
export function coralUnitsFromInfo(
  info: CoralInfo | null,
  decidedBy: CoralDetection['decidedBy'],
): readonly ComputeUnit[] {
  if (info === null) return []
  const units: ComputeUnit[] = []
  for (const group of info.units ?? []) {
    for (let index = 0; index < group.count; index++)
      units.push({
        id: `tpu:${group.bus}:${index}`,
        kind: 'tpu',
        vendor: 'google',
        model: 'Coral Edge TPU',
        bus: group.bus,
        openable: true,
        evidence: `coral ${group.bus} (${decidedBy})`,
      })
  }
  for (const group of info.unavailable ?? []) {
    for (let index = 0; index < group.count; index++)
      units.push({
        id: `tpu:${group.bus}:${group.reason}:${index}`,
        kind: 'tpu',
        vendor: 'google',
        model: 'Coral Edge TPU',
        bus: group.bus,
        openable: false,
        unavailableReason: group.reason,
        evidence: `coral ${group.bus} present, ${group.reason}`,
      })
  }
  return units
}

/** Whether a node opens; one that exists but does not is recorded in `refused`. */
function opens(fsx: ComputeFsView, path: string, refused: string[]): boolean {
  if (fsx.canOpen(path)) return true
  if (fsx.exists(path)) refused.push(path)
  return false
}

/** Openable `/dev/dri/renderD*` nodes, each described by its sysfs vendor / device id. */
function renderNodeUnits(fsx: ComputeFsView, refused: string[]): ComputeUnit[] {
  const units: ComputeUnit[] = []
  for (const name of fsx.list('/dev/dri')) {
    const devicePath = `/dev/dri/${name}`
    if (!RENDER_NODE_NAME.test(name) || !opens(fsx, devicePath, refused)) continue
    const sysfs = `/sys/class/drm/${name}/device`
    const vendor = fsx.read(`${sysfs}/vendor`).toLowerCase()
    const one = {
      listRenderNodes: (): readonly string[] => [devicePath],
      readVendor: (): string => vendor,
      readDevice: (): string => fsx.read(`${sysfs}/device`),
    }
    const intel = classifyIntelAccelerators(one).gpu
    if (intel !== null) {
      units.push({
        id: `gpu:${name}`,
        kind: 'gpu',
        vendor: 'intel',
        model: intel.name,
        devicePath,
        openable: true,
        evidence: `${devicePath} opens, ${sysfs}/vendor ${PCI_VENDOR_INTEL}`,
      })
      continue
    }
    const amd = classifyAmdAccelerators(one).gpu
    if (amd !== null) {
      units.push({
        id: `gpu:${name}`,
        kind: 'gpu',
        vendor: 'amd',
        model: amd.name,
        devicePath,
        openable: true,
        evidence: `${devicePath} opens, ${sysfs}/vendor ${PCI_VENDOR_AMD_GPU}`,
      })
      continue
    }
    if (vendor === PCI_VENDOR_NVIDIA)
      units.push({
        id: `gpu:${name}`,
        kind: 'gpu',
        vendor: 'nvidia',
        model: 'NVIDIA GPU',
        devicePath,
        openable: true,
        evidence: `${devicePath} opens, ${sysfs}/vendor ${PCI_VENDOR_NVIDIA}`,
      })
  }
  return units
}

/** Openable `/dev/nvidia<N>` nodes, described by nvidia-smi when it answers. */
async function nvidiaNodeUnits(
  host: ComputeProbeHost,
  renderNvidia: readonly ComputeUnit[],
  refused: string[],
): Promise<ComputeUnit[]> {
  const nodes = host.fs
    .list('/dev')
    .filter((n) => NVIDIA_NODE_NAME.test(n) && opens(host.fs, `/dev/${n}`, refused))
  const wsl =
    nodes.length === 0 && renderNvidia.length === 0 && opens(host.fs, WSL_GPU_NODE, refused)
  if (nodes.length === 0 && renderNvidia.length === 0 && !wsl) return []
  const smi = await host.nvidiaSmi()
  // WSL2 has no /dev/nvidiaN: the paravirtual /dev/dxg is the node, and only
  // nvidia-smi answering says the card behind it is NVIDIA.
  if (wsl)
    return smi === null
      ? []
      : [
          {
            id: 'gpu:dxg',
            kind: 'gpu',
            vendor: 'nvidia',
            model: smi.name,
            ...(smi.memoryMB === undefined ? {} : { memoryMB: smi.memoryMB }),
            devicePath: WSL_GPU_NODE,
            openable: true,
            evidence: 'wsl2 /dev/dxg + nvidia-smi',
          },
        ]
  const describe = (index: number): { model: string; memoryMB?: number } => ({
    model: index === 0 ? (smi?.name ?? 'NVIDIA GPU') : 'NVIDIA GPU',
    ...(index === 0 && smi?.memoryMB !== undefined ? { memoryMB: smi.memoryMB } : {}),
  })
  if (nodes.length === 0)
    // Only a DRM render node proves the card here; the tool describes the first.
    return renderNvidia.map((unit, index) => ({ ...unit, ...describe(index) }))
  return nodes.map((name, index) => ({
    id: `gpu:${name}`,
    kind: 'gpu',
    vendor: 'nvidia',
    ...describe(index),
    devicePath: `/dev/${name}`,
    openable: true,
    evidence: `/dev/${name} opens`,
  }))
}

/** The accel nodes this process can open, as the NPU classifiers' filesystem seam. */
function accelNpuUnits(
  host: ComputeProbeHost,
  intelPresent: boolean,
  refused: string[],
): ComputeUnit[] {
  const { fs: fsx } = host
  const units: ComputeUnit[] = []
  for (const name of fsx.list('/dev/accel')) {
    const devicePath = `/dev/accel/${name}`
    if (!ACCEL_NODE_NAME.test(name) || !opens(fsx, devicePath, refused)) continue
    const vendor = fsx.read(`/sys/class/accel/${name}/device/vendor`).toLowerCase()
    const seam = {
      listDir: (dir: string): readonly string[] =>
        dir === '/dev/accel' || dir === '/sys/class/accel' ? [name] : [],
      exists: (path: string): boolean => fsx.exists(path),
      readFile: (path: string): string => fsx.read(path),
    }
    const arch = host.os.arch()
    const platform = host.os.platform()
    if (vendor === PCI_VENDOR_AMD_NPU) {
      const amd = classifyAmdNpu({ platform, arch, amdPresent: true }, seam)
      if (amd !== null)
        units.push({
          id: `npu:${name}`,
          kind: 'npu',
          vendor: 'amd',
          ...(amd.name === undefined ? {} : { model: amd.name }),
          ...(amd.generation === undefined ? {} : { generation: amd.generation }),
          devicePath,
          openable: true,
          evidence: `${devicePath} opens, /sys/class/accel/${name}/device/vendor ${vendor}`,
        })
      continue
    }
    // `intel_vpu` names its vendor; a sysfs that cannot be read falls back to
    // "an Intel host" so an accel node on an Intel CPU is still an NPU.
    if (vendor === PCI_VENDOR_INTEL || (vendor === '' && intelPresent)) {
      const intel = classifyIntelNpu({ platform, arch, intelPresent: true }, seam)
      if (intel !== null)
        units.push({
          id: `npu:${name}`,
          kind: 'npu',
          vendor: 'intel',
          ...(intel.name === undefined ? {} : { model: intel.name }),
          devicePath,
          openable: true,
          evidence: `${devicePath} opens, ${vendor === '' ? 'Intel host' : `vendor ${vendor}`}`,
        })
    }
  }
  return units
}

async function linuxUnits(
  host: ComputeProbeHost,
  cpu: ComputeUnit,
  refused: string[],
): Promise<ComputeUnit[]> {
  const render = renderNodeUnits(host.fs, refused)
  const nvidia = await nvidiaNodeUnits(
    host,
    render.filter((u) => u.vendor === 'nvidia'),
    refused,
  )
  const gpus = [...render.filter((u) => u.vendor !== 'nvidia'), ...nvidia]
  const intelPresent = cpu.vendor === 'intel' || gpus.some((u) => u.vendor === 'intel')
  return [...gpus, ...accelNpuUnits(host, intelPresent, refused)]
}

function darwinUnits(host: ComputeProbeHost): ComputeUnit[] {
  if (host.os.arch() !== 'arm64') return []
  const evidence = 'darwin arm64: unified-memory SoC, no device node'
  return [
    {
      id: 'gpu:apple',
      kind: 'gpu',
      vendor: 'apple',
      model: 'Apple Silicon GPU',
      openable: true,
      evidence,
    },
    {
      id: 'npu:apple-ane',
      kind: 'npu',
      vendor: 'apple',
      model: 'Apple Neural Engine',
      openable: true,
      evidence,
    },
  ]
}

async function windowsUnits(host: ComputeProbeHost): Promise<ComputeUnit[]> {
  const units: ComputeUnit[] = []
  const [smi, win] = await Promise.all([host.nvidiaSmi(), host.windows()])
  const evidence = `windows ${win.source}`
  if (win.gpu !== null && (win.gpu.type === 'intel' || win.gpu.type === 'amd'))
    units.push({
      id: `gpu:win:${win.gpu.type}`,
      kind: 'gpu',
      vendor: win.gpu.type,
      model: win.gpu.name,
      openable: true,
      evidence,
    })
  const nvidia = smi ?? win.nvidia
  if (nvidia !== null)
    units.push({
      id: 'gpu:win:nvidia',
      kind: 'gpu',
      vendor: 'nvidia',
      model: nvidia.name,
      ...(nvidia.memoryMB === undefined ? {} : { memoryMB: nvidia.memoryMB }),
      openable: true,
      evidence: smi === null ? evidence : 'nvidia-smi',
    })
  if (win.npu !== null && win.npu.type === 'amd-xdna')
    units.push({
      id: 'npu:win:amd',
      kind: 'npu',
      vendor: 'amd',
      ...(win.npu.name === undefined ? {} : { model: win.npu.name }),
      ...(win.npu.generation === undefined ? {} : { generation: win.npu.generation }),
      openable: true,
      evidence,
    })
  return units
}

/** Build the node's compute inventory. Never throws on a missing device. */
export async function probeComputeInventory(host: ComputeProbeHost): Promise<ComputeProbeResult> {
  const platform = host.os.platform()
  const cpu = cpuUnit(host)
  const refused: string[] = []
  let hostUnits: ComputeUnit[] = []
  if (platform === 'linux') hostUnits = await linuxUnits(host, cpu, refused)
  else if (platform === 'darwin') hostUnits = darwinUnits(host)
  else if (platform === 'win32') hostUnits = await windowsUnits(host)
  const coral = detectCoralAccelerator(host.coral, host.delegateHost)
  return {
    refused,
    inventory: {
      platform,
      arch: host.os.arch(),
      units: [cpu, ...hostUnits, ...coralUnitsFromInfo(coral.info, coral.decidedBy)],
    },
    coral,
  }
}
