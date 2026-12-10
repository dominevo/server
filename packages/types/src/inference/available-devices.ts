/**
 * `availableDevices` (D1137): the ONE answer to "which runtimes and devices can
 * this node run", computed from its compute inventory and the rule table
 * (`device-rules.ts`). The UI catalog, the node default and dispatch
 * enumeration are views over this list (`runtime-capabilities.ts`); policy
 * (preferences, a pin, "never auto-pick" for a Coral) is applied on top of it
 * and never adds a device to it.
 *
 * Pure: no I/O. An inventory is the input, never the machine.
 */
import type { AcceleratorCompute } from '../pipeline/auto-tune/accelerator-compute.js'
import type { CoralInfo, GpuInfo, HardwareInfo, NvidiaInfo } from '../interfaces/platform.js'
import {
  coralInfoFromUnits,
  hardwareInfoFromInventory,
  type ComputeInventory,
  type ComputeUnit,
  type ComputeVendor,
} from './compute-inventory.js'
import { coralUsableUnits, type CoralUnitAddress } from './coral-units.js'
import {
  DEVICE_RULES,
  ONNX_CUDA_EP,
  RUNTIME_HOSTS,
  type DispatchBody,
  type DispatchFormat,
  type HostCondition,
  type UnitSpec,
} from './device-rules.js'
import type { DeviceOption, RuntimeId } from './runtime-capabilities.js'

/** What is installed on the node, as opposed to what the hardware can do. */
export interface InstalledComponents {
  /** `ort.get_available_providers()`; empty = none reported. */
  readonly onnxExecutionProviders: readonly string[]
  /** The ONNX WebGPU plugin EP is installed and an adapter opened (accelerator facts name it). */
  readonly webgpuAdapter: boolean
}

/** How a device is dispatched to: one pool per entry. */
export interface DispatchDevice {
  readonly backend: string
  readonly device: string
  readonly format: DispatchFormat
  readonly score: number
  /** Names the node-default entry the device belongs to. */
  readonly reason: string
  readonly deviceMarker?: 'openvino-cpu-x64'
}

export interface AvailableDevice {
  readonly ruleId: string
  readonly runtime: RuntimeId
  /** The option the UI offers; null when the device is dispatch-only. */
  readonly ui: DeviceOption | null
  /** How dispatch addresses it; null when the device is offered but never dispatched. */
  readonly dispatch: DispatchDevice | null
}

export interface AvailableDevices {
  readonly runtimes: readonly RuntimeId[]
  readonly devices: readonly AvailableDevice[]
}

function unitMatches(unit: ComputeUnit, spec: UnitSpec, installed: InstalledComponents): boolean {
  if (unit.kind !== spec.kind) return false
  if (spec.vendor !== undefined && unit.vendor !== spec.vendor) return false
  if (
    spec.onnxProvider !== undefined &&
    !installed.onnxExecutionProviders.includes(spec.onnxProvider)
  )
    return false
  return spec.presence === 'any' || unit.openable
}

function present(
  inventory: ComputeInventory | null,
  spec: UnitSpec,
  installed: InstalledComponents,
): boolean {
  return inventory?.units.some((u) => unitMatches(u, spec, installed)) ?? false
}

function holds(
  condition: HostCondition,
  inventory: ComputeInventory | null,
  installed: InstalledComponents,
): boolean {
  if (condition.needsNo?.some((spec) => present(inventory, spec, installed)) === true) return false
  // An absence cannot be proved over units that were never looked at.
  if (condition.needsNo !== undefined && inventory?.partial === true) return false
  const readsHost =
    condition.knownHost !== undefined ||
    condition.platform !== undefined ||
    condition.notPlatform !== undefined ||
    condition.arch !== undefined ||
    condition.needs !== undefined ||
    condition.needsAny !== undefined ||
    condition.onnxProvider !== undefined ||
    condition.webgpuAdapter !== undefined
  if (inventory === null) return !readsHost
  if (condition.platform !== undefined && !condition.platform.includes(inventory.platform))
    return false
  if (condition.notPlatform?.includes(inventory.platform) === true) return false
  if (condition.arch !== undefined && condition.arch !== inventory.arch) return false
  if (condition.needs?.some((spec) => !present(inventory, spec, installed)) === true) return false
  if (
    condition.needsAny !== undefined &&
    !condition.needsAny.some((spec) => present(inventory, spec, installed))
  )
    return false
  if (condition.webgpuAdapter === true && !installed.webgpuAdapter) return false
  if (
    condition.onnxProvider !== undefined &&
    !installed.onnxExecutionProviders.includes(condition.onnxProvider)
  )
    return false
  return true
}

function coralUnitOption(unit: CoralUnitAddress): DeviceOption {
  const bus = unit.bus === 'pci' ? 'PCIe' : 'USB'
  const label = unit.index === 0 ? `Coral ${bus}` : `Coral ${bus} ${unit.index + 1}`
  return { value: unit.device, label }
}

function dispatchOf(
  body: DispatchBody,
  device: string,
  inventory: ComputeInventory | null,
  installed: InstalledComponents,
): DispatchDevice | null {
  if (body.when !== undefined && !holds(body.when, inventory, installed)) return null
  const boosted =
    body.boost !== undefined && holds(body.boost.when, inventory, installed) ? body.boost.add : 0
  return {
    backend: body.backend,
    device,
    format: body.format,
    score: body.score + boosted,
    reason: body.reason,
    ...(body.deviceMarker === undefined ? {} : { deviceMarker: body.deviceMarker }),
  }
}

/**
 * Every (runtime, device) the node can use, from its inventory. `null` = the
 * probe has not answered: only the rows that need no host fact apply.
 */
export function availableDevices(
  inventory: ComputeInventory | null,
  installed: InstalledComponents,
): AvailableDevices {
  const installable = RUNTIME_HOSTS.filter((r) => holds(r.when, inventory, installed)).map(
    (r) => r.runtime,
  )
  const found: AvailableDevice[] = []
  const aliases = new Set<string>()
  for (const rule of DEVICE_RULES) {
    if (!installable.includes(rule.runtime) || !holds(rule.when, inventory, installed)) continue
    if ('perCoralUnit' in rule) {
      const units = coralUsableUnits(coralInfoFromUnits(inventory?.units ?? []))
      for (const unit of units) {
        found.push({
          ruleId: rule.id,
          runtime: rule.runtime,
          ui: coralUnitOption(unit),
          dispatch: dispatchOf(rule.dispatch, unit.device, inventory, installed),
        })
      }
      continue
    }
    const ui =
      rule.ui !== undefined &&
      (rule.ui.when === undefined || holds(rule.ui.when, inventory, installed))
        ? { value: rule.ui.value, label: rule.ui.label }
        : null
    const dispatch =
      rule.dispatch === undefined
        ? null
        : dispatchOf(rule.dispatch, rule.dispatch.device, inventory, installed)
    if (ui === null && dispatch === null) continue
    if (rule.ui?.alias === true) aliases.add(rule.id)
    found.push({ ruleId: rule.id, runtime: rule.runtime, ui, dispatch })
  }
  // An alias names no unit: it stands only beside a dispatchable device of its runtime.
  const devices = found.filter(
    (d) =>
      !aliases.has(d.ruleId) ||
      found.some((o) => o.runtime === d.runtime && !aliases.has(o.ruleId) && o.dispatch !== null),
  )
  // A runtime is offered only when it has at least one device.
  const runtimes = installable.filter((id) => devices.some((d) => d.runtime === id))
  return { runtimes, devices }
}

/**
 * Devices the table does not offer on this host but that an operator PINNED and
 * that still open (`pinWhen`): dispatch keeps them, the list never offers them.
 * A pin on anything else keeps its refusal. `pinnedKeys` are dispatch keys
 * (`openvino:cpu`).
 */
export function pinnedDevices(
  inventory: ComputeInventory | null,
  installed: InstalledComponents,
  pinnedKeys: readonly string[],
): readonly AvailableDevice[] {
  const offered = availableDevices(inventory, installed)
  const installable = RUNTIME_HOSTS.filter((r) => holds(r.when, inventory, installed)).map(
    (r) => r.runtime,
  )
  const out: AvailableDevice[] = []
  for (const rule of DEVICE_RULES) {
    if (rule.pinWhen === undefined || !('dispatch' in rule) || rule.dispatch === undefined) continue
    if ('perCoralUnit' in rule || !installable.includes(rule.runtime)) continue
    const key = `${rule.dispatch.backend}:${rule.dispatch.device}`
    if (!pinnedKeys.includes(key) || offered.devices.some((d) => d.ruleId === rule.id)) continue
    if (!holds(rule.pinWhen, inventory, installed)) continue
    const dispatch = dispatchOf(rule.dispatch, rule.dispatch.device, inventory, installed)
    if (dispatch !== null) out.push({ ruleId: rule.id, runtime: rule.runtime, ui: null, dispatch })
  }
  return out
}

// ---------------------------------------------------------------------------
// The compat boundary: legacy hardware slots -> units (D1137)
//
// A node that predates the inventory reports `gpu` / `gpus` / `npu` / `coral` /
// `nvidia` slots and no units. This section is the ONE place those slots are
// read (guard `check-no-hardware-slot-readers`): it turns them into units, and
// every other reader asks the units. It goes when the oldest node that reports
// slots is gone.
// ---------------------------------------------------------------------------

export interface HostFacts {
  readonly inventory: ComputeInventory | null
  readonly installed: InstalledComponents
}

/** One GPU / NPU slot as a probe report carries it (a wider `type` than `HardwareInfo` knows). */
export interface SlotDevice {
  readonly type: string
  readonly name?: string
}

/** The NVIDIA slot as a report carries it: present, and whether the CUDA execution provider exists. */
export interface SlotNvidia {
  readonly name: string
  readonly memoryMB?: number
  readonly usable: boolean
}

/**
 * The slot-shaped part of a hardware report: `HardwareInfo`, the kernel's
 * `KernelInferenceHardware` and the pipeline's `ProbedHardware` all satisfy it.
 */
export interface HardwareSlots {
  readonly cpuModel?: string
  readonly gpu?: SlotDevice | null
  /** Every GPU of a multi-GPU host (`gpu` is the first); absent = `gpu` is the only one. */
  readonly gpus?: readonly SlotDevice[]
  readonly npu?: SlotDevice | null
  readonly coral?: CoralInfo | null
  readonly nvidia?: SlotNvidia | null
  readonly accelerators?: readonly AcceleratorCompute[]
  /** Only platform and arch are known: no unit is proved absent. */
  readonly unprobed?: true
  /**
   * The node's own compute inventory, from a probe that has one. When present
   * the units come from it and every slot above is ignored.
   */
  readonly inventory?: ComputeInventory
}

/** The host a report belongs to. A platform / arch this build does not know is narrowed to a default. */
export interface SlotHost {
  readonly platform: string
  readonly arch: string
}

/** The accelerator-facts record the WebGPU plugin answered for (`accelerator_facts.py`). */
const WEBGPU_DEVICE_KEY = 'onnx:webgpu'

const NO_COMPONENTS: InstalledComponents = {
  onnxExecutionProviders: [],
  webgpuAdapter: false,
}

function slotVendor(type: string): ComputeVendor {
  if (type === 'nvidia' || type === 'amd' || type === 'intel' || type === 'apple') return type
  return 'unknown'
}

function npuVendor(type: string): ComputeVendor {
  if (type === 'apple-ane') return 'apple'
  if (type === 'intel-npu') return 'intel'
  if (type === 'amd-xdna') return 'amd'
  return 'unknown'
}

const KNOWN_GPU_TYPES = ['nvidia', 'amd', 'intel', 'apple'] as const
const KNOWN_NPU_TYPES = ['apple-ane', 'intel-npu', 'amd-xdna'] as const
const KNOWN_PLATFORMS = ['darwin', 'linux', 'win32'] as const
const KNOWN_ARCHES = ['arm64', 'x64'] as const

function knownPlatform(p: string): HardwareInfo['platform'] {
  return KNOWN_PLATFORMS.find((v) => v === p) ?? 'linux'
}

function knownArch(a: string): HardwareInfo['arch'] {
  return KNOWN_ARCHES.find((v) => v === a) ?? 'x64'
}

function slotUnits(hw: HardwareSlots): readonly ComputeUnit[] {
  const units: ComputeUnit[] = [
    {
      id: 'cpu',
      kind: 'cpu',
      vendor: 'unknown',
      ...(hw.cpuModel === undefined ? {} : { model: hw.cpuModel }),
      openable: true,
      evidence: 'HardwareInfo',
    },
  ]
  // `gpus` carries every GPU a host has (an Intel iGPU beside an AMD card); the
  // single `gpu` slot is its first. A report without the list has the one.
  const gpus = hw.gpus ?? (hw.gpu == null ? [] : [hw.gpu])
  for (const gpu of gpus)
    units.push({
      id: `gpu:${gpu.type}`,
      kind: 'gpu',
      vendor: slotVendor(gpu.type),
      ...(gpu.name === undefined ? {} : { model: gpu.name }),
      openable: true,
      evidence: 'HardwareInfo.gpu',
    })
  if (hw.nvidia != null && !gpus.some((g) => g.type === 'nvidia'))
    units.push({
      id: 'gpu:nvidia',
      kind: 'gpu',
      vendor: 'nvidia',
      model: hw.nvidia.name,
      openable: true,
      evidence: 'HardwareInfo.nvidia',
    })
  if (hw.npu != null)
    units.push({
      id: `npu:${hw.npu.type}`,
      kind: 'npu',
      vendor: npuVendor(hw.npu.type),
      ...(hw.npu.name === undefined ? {} : { model: hw.npu.name }),
      openable: true,
      evidence: 'HardwareInfo.npu',
    })
  return units
}

function coralUnits(hw: HardwareSlots): readonly ComputeUnit[] {
  if (hw.coral == null) return []
  const units: ComputeUnit[] = coralUsableUnits(hw.coral).map((u) => ({
    id: `tpu:${u.bus}:${u.index}`,
    kind: 'tpu',
    vendor: 'google',
    bus: u.bus,
    openable: true,
    evidence: 'HardwareInfo.coral',
  }))
  for (const group of hw.coral.unavailable ?? []) {
    for (let i = 0; i < group.count; i++) {
      units.push({
        id: `tpu:${group.bus}:unavailable:${group.reason}:${i}`,
        kind: 'tpu',
        vendor: 'google',
        bus: group.bus,
        openable: false,
        unavailableReason: group.reason,
        evidence: 'HardwareInfo.coral.unavailable',
      })
    }
  }
  return units
}

function nvidiaInfoOf(slot: SlotNvidia): NvidiaInfo {
  const base = {
    type: 'nvidia' as const,
    name: slot.name,
    ...(slot.memoryMB === undefined ? {} : { memoryMB: slot.memoryMB }),
  }
  return slot.usable
    ? { ...base, usable: true }
    : { ...base, usable: false, reason: 'no-cuda-execution-provider' }
}

/** The units a slot-shaped report stands for. Host-agnostic: platform and arch are not units. */
export function unitsOfSlots(slots: HardwareSlots | null): readonly ComputeUnit[] {
  if (slots === null) return []
  if (slots.inventory !== undefined) return slots.inventory.units
  return [...slotUnits(slots), ...coralUnits(slots)]
}

function installedOfSlots(slots: HardwareSlots): InstalledComponents {
  return {
    onnxExecutionProviders: slots.nvidia?.usable === true ? [ONNX_CUDA_EP] : [],
    webgpuAdapter: slots.accelerators?.some((a) => a.deviceKey === WEBGPU_DEVICE_KEY) === true,
  }
}

/**
 * The host facts a slot-shaped report on `host` stands for. `null` slots mean
 * the probe has not answered: the inventory is partial, nothing is proved absent.
 */
export function hostFactsOfSlots(slots: HardwareSlots | null, host: SlotHost): HostFacts {
  const platform = knownPlatform(host.platform)
  const arch = knownArch(host.arch)
  if (slots === null) {
    return { inventory: { platform, arch, units: [], partial: true }, installed: NO_COMPONENTS }
  }
  return {
    inventory: {
      platform,
      arch,
      units: [...unitsOfSlots(slots)],
      ...(slots.unprobed === true || slots.inventory?.partial === true
        ? { partial: true as const }
        : {}),
    },
    installed: installedOfSlots(slots),
  }
}

/**
 * The inventory a legacy `HardwareInfo` stands for — so the three views, which
 * still take a `HardwareInfo`, read {@link availableDevices} like everything
 * else. `null` (no probe yet) stays "no inventory".
 */
export function hostFactsOfHardware(hw: HardwareInfo | null): HostFacts {
  if (hw === null) return { inventory: null, installed: NO_COMPONENTS }
  return hostFactsOfSlots(hw, hw)
}

/**
 * A `HardwareInfo` for `host` out of a slot-shaped report, for the views that
 * still take one. Every slot is narrowed to what `HardwareInfo` types; `null`
 * slots (no answer yet) are `unprobed`, never "looked and found none".
 */
export function hardwareInfoOfSlots(slots: HardwareSlots | null, host: SlotHost): HardwareInfo {
  const base = {
    platform: knownPlatform(host.platform),
    arch: knownArch(host.arch),
    cpuModel: '',
    cpuCores: 0,
    totalRAM_MB: 0,
    availableRAM_MB: 0,
  }
  if (slots === null) return { ...base, gpu: null, npu: null, unprobed: true }
  if (slots.inventory !== undefined) {
    return {
      ...hardwareInfoFromInventory(slots.inventory, base),
      platform: base.platform,
      arch: base.arch,
      ...(slots.accelerators === undefined ? {} : { accelerators: slots.accelerators }),
    }
  }
  const gpuOf = (g: SlotDevice | null | undefined): GpuInfo | null => {
    const type = g == null ? undefined : KNOWN_GPU_TYPES.find((v) => v === g.type)
    return type === undefined ? null : { type, name: '' }
  }
  const gpus: GpuInfo[] = []
  for (const g of slots.gpus ?? []) {
    const one = gpuOf(g)
    if (one !== null) gpus.push(one)
  }
  const npuType = slots.npu == null ? undefined : KNOWN_NPU_TYPES.find((v) => v === slots.npu?.type)
  return {
    ...base,
    gpu: gpuOf(slots.gpu),
    npu: npuType === undefined ? null : { type: npuType },
    coral: slots.coral?.type === 'coral-edgetpu' ? slots.coral : null,
    nvidia: slots.nvidia == null ? null : nvidiaInfoOf(slots.nvidia),
    ...(gpus.length > 1 ? { gpus } : {}),
    ...(slots.accelerators === undefined ? {} : { accelerators: slots.accelerators }),
  }
}

// ---------------------------------------------------------------------------
// Questions over units — what every other reader asks
// ---------------------------------------------------------------------------

/** The first openable unit of `kind` (and `vendor`, when given). */
export function findUnit(
  units: readonly ComputeUnit[],
  kind: ComputeUnit['kind'],
  vendor?: ComputeVendor,
): ComputeUnit | undefined {
  return units.find(
    (u) => u.kind === kind && u.openable && (vendor === undefined || u.vendor === vendor),
  )
}

/** Is there an openable unit of `kind` (and `vendor`, when given). */
export function hasUnit(
  units: readonly ComputeUnit[],
  kind: ComputeUnit['kind'],
  vendor?: ComputeVendor,
): boolean {
  return findUnit(units, kind, vendor) !== undefined
}

/** Is an NVIDIA card present AND able to run inference (the CUDA execution provider exists). */
export function nvidiaUsable(installed: InstalledComponents): boolean {
  return installed.onnxExecutionProviders.includes(ONNX_CUDA_EP)
}
