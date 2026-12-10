/**
 * The compute inventory (D1137): what a node CAN compute with, as ONE list of
 * units built by ONE probe. A unit exists only when its device node is present
 * and openable in the probing process; a name, a sysfs vendor id or a CPU model
 * string may describe a unit, never create one. The CPU is always one unit.
 *
 * `HardwareInfo`'s gpu / npu / coral / nvidia slots are a VIEW of this list
 * ({@link hardwareInfoFromInventory}), kept while consumers migrate.
 */
import { z } from 'zod'
import type {
  CoralBusUnits,
  CoralInfo,
  CoralUnavailableUnits,
  GpuInfo,
  HardwareInfo,
  NpuInfo,
} from '../interfaces/platform.js'
import { describeNvidia } from './runtime-capabilities.js'

export const computeUnitKindSchema = z.enum(['cpu', 'gpu', 'npu', 'tpu'])
export type ComputeUnitKind = z.infer<typeof computeUnitKindSchema>

export const computeVendorSchema = z.enum(['intel', 'amd', 'nvidia', 'apple', 'google', 'unknown'])
export type ComputeVendor = z.infer<typeof computeVendorSchema>

/** The bus a `tpu` unit sits on. */
export const computeUnitBusSchema = z.enum(['usb', 'pci'])
export type ComputeUnitBus = z.infer<typeof computeUnitBusSchema>

export const computeUnitSchema = z.object({
  /** Stable within one probe: `cpu`, `gpu:renderD128`, `gpu:nvidia0`, `npu:accel0`, `tpu:usb:0`, … */
  id: z.string().min(1),
  kind: computeUnitKindSchema,
  vendor: computeVendorSchema,
  /** A descriptive name (the GPU name, the CPU model). Never evidence of presence. */
  model: z.string().optional(),
  arch: z.string().optional(),
  /** The device node that proves presence, when the platform has one. */
  devicePath: z.string().optional(),
  /** Present AND openable in the probing process. A unit that is present but not openable is `false`. */
  openable: z.boolean(),
  /** One line saying what made the probe believe this unit exists. */
  evidence: z.string().min(1),
  /** `gpu`: dedicated memory, when the vendor tool reported it. */
  memoryMB: z.number().optional(),
  /** `npu`, AMD XDNA: the generation the PCI id names. */
  generation: z.enum(['xdna1', 'xdna2']).optional(),
  /** `tpu`: the bus the unit sits on. */
  bus: computeUnitBusSchema.optional(),
  /** `tpu`, `openable: false`: why a present unit cannot run. */
  unavailableReason: z.enum(['driver-missing', 'device-not-accessible']).optional(),
})
export type ComputeUnit = z.infer<typeof computeUnitSchema>

export const computePlatformSchema = z.enum(['darwin', 'linux', 'win32'])
export const computeArchSchema = z.enum(['arm64', 'x64'])

export const computeInventorySchema = z.object({
  platform: computePlatformSchema,
  arch: computeArchSchema,
  units: z.array(computeUnitSchema),
  /** Only platform and arch are known: a rule that needs the ABSENCE of a unit cannot hold. */
  partial: z.literal(true).optional(),
})
export type ComputeInventory = z.infer<typeof computeInventorySchema>

/** The host facts that are not compute units. */
export interface HostMemory {
  readonly cpuCores: number
  readonly totalRAM_MB: number
  readonly availableRAM_MB: number
}

const OPENABLE_GPU_VENDORS: readonly ComputeVendor[] = ['intel', 'amd', 'apple']

function gpuInfoOf(unit: ComputeUnit): GpuInfo | null {
  if (unit.vendor !== 'intel' && unit.vendor !== 'amd' && unit.vendor !== 'apple') return null
  return { type: unit.vendor, name: unit.model ?? `${unit.vendor} GPU` }
}

/** Every openable GPU, integrated vendors in slot order: Intel, then AMD, then Apple. */
function gpuList(units: readonly ComputeUnit[]): readonly GpuInfo[] {
  const gpus = units.filter((u) => u.kind === 'gpu' && u.openable)
  const out: GpuInfo[] = []
  for (const vendor of OPENABLE_GPU_VENDORS) {
    for (const hit of gpus.filter((u) => u.vendor === vendor)) {
      const info = gpuInfoOf(hit)
      if (info !== null) out.push(info)
    }
  }
  return out
}

/** The integrated GPU slot: Intel, then AMD, then Apple — an NVIDIA card never takes it. */
/** The integrated GPU of a unit list, as `{ type, name }`: Intel, then AMD, then Apple. */
export function integratedGpuOfUnits(units: readonly ComputeUnit[]): GpuInfo | null {
  const gpus = units.filter((u) => u.kind === 'gpu' && u.openable)
  for (const vendor of OPENABLE_GPU_VENDORS) {
    const hit = gpus.find((u) => u.vendor === vendor)
    if (hit !== undefined) return gpuInfoOf(hit)
  }
  return null
}

function npuInfoOf(unit: ComputeUnit): NpuInfo | null {
  if (unit.vendor === 'apple') return { type: 'apple-ane' }
  if (unit.vendor === 'intel')
    return { type: 'intel-npu', name: unit.model ?? 'Intel AI Boost NPU' }
  if (unit.vendor === 'amd')
    return {
      type: 'amd-xdna',
      name: unit.model ?? 'AMD XDNA NPU',
      ...(unit.generation === undefined ? {} : { generation: unit.generation }),
    }
  return null
}

/** The NPU of a unit list, as `{ type, name }`. */
export function npuOfUnits(units: readonly ComputeUnit[]): NpuInfo | null {
  for (const unit of units) {
    if (unit.kind !== 'npu' || !unit.openable) continue
    const info = npuInfoOf(unit)
    if (info !== null) return info
  }
  return null
}

function countBus(units: readonly ComputeUnit[], bus: ComputeUnitBus): number {
  return units.filter((u) => u.bus === bus).length
}

/** Coral Edge TPU units, grouped the way the classifier reports them. */
export function coralInfoFromUnits(units: readonly ComputeUnit[]): CoralInfo | null {
  const tpus = units.filter((u) => u.kind === 'tpu' && u.bus !== undefined)
  if (tpus.length === 0) return null
  const usable = tpus.filter((u) => u.openable)
  const busUnits: CoralBusUnits[] = []
  for (const bus of ['usb', 'pci'] as const) {
    const count = countBus(usable, bus)
    if (count > 0) busUnits.push({ bus, count })
  }
  const unavailable: CoralUnavailableUnits[] = []
  const missing = tpus.filter((u) => !u.openable)
  const reasons: readonly (readonly [
    ComputeUnitBus,
    'driver-missing' | 'device-not-accessible',
  ])[] = [
    ['usb', 'device-not-accessible'],
    ['pci', 'driver-missing'],
    ['pci', 'device-not-accessible'],
  ]
  for (const [bus, reason] of reasons) {
    const count = missing.filter((u) => u.bus === bus && u.unavailableReason === reason).length
    if (count > 0) unavailable.push({ bus, count, reason })
  }
  return unavailable.length > 0
    ? { type: 'coral-edgetpu', units: busUnits, unavailable }
    : { type: 'coral-edgetpu', units: busUnits }
}

function nvidiaSlot(units: readonly ComputeUnit[]): HardwareInfo['nvidia'] {
  const hit = units.find((u) => u.kind === 'gpu' && u.vendor === 'nvidia' && u.openable)
  if (hit === undefined) return null
  return describeNvidia(
    {
      name: hit.model ?? 'NVIDIA GPU',
      ...(hit.memoryMB === undefined ? {} : { memoryMB: hit.memoryMB }),
    },
    null,
  )
}

/**
 * The legacy `HardwareInfo` view of an inventory — the ONE place the single
 * gpu / npu / coral / nvidia slots are filled. Memory and core count are host
 * facts, not units, so the caller supplies them.
 */
export function hardwareInfoFromInventory(
  inventory: ComputeInventory,
  memory: HostMemory,
): HardwareInfo {
  const cpu = inventory.units.find((u) => u.kind === 'cpu')
  const nvidia = nvidiaSlot(inventory.units)
  const gpus = gpuList(inventory.units)
  return {
    platform: inventory.platform,
    arch: inventory.arch,
    cpuModel: cpu?.model ?? 'unknown',
    cpuCores: memory.cpuCores,
    totalRAM_MB: memory.totalRAM_MB,
    availableRAM_MB: memory.availableRAM_MB,
    gpu: integratedGpuOfUnits(inventory.units),
    ...(gpus.length > 1 ? { gpus } : {}),
    npu: npuOfUnits(inventory.units),
    coral: coralInfoFromUnits(inventory.units),
    ...(nvidia === null ? {} : { nvidia }),
  }
}
