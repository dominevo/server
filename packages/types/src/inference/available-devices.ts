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
import type { HardwareInfo } from '../interfaces/platform.js'
import {
  coralInfoFromUnits,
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
// The bridge from the legacy HardwareInfo slots
// ---------------------------------------------------------------------------

export interface HostFacts {
  readonly inventory: ComputeInventory | null
  readonly installed: InstalledComponents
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

function npuVendor(type: NonNullable<HardwareInfo['npu']>['type']): ComputeVendor {
  if (type === 'apple-ane') return 'apple'
  if (type === 'intel-npu') return 'intel'
  return 'amd'
}

function slotUnits(hw: HardwareInfo): readonly ComputeUnit[] {
  const units: ComputeUnit[] = [
    {
      id: 'cpu',
      kind: 'cpu',
      vendor: 'unknown',
      model: hw.cpuModel,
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
      model: gpu.name,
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
      model: hw.npu.name,
      openable: true,
      evidence: 'HardwareInfo.npu',
    })
  return units
}

function coralUnits(hw: HardwareInfo): readonly ComputeUnit[] {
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

/**
 * The inventory a legacy `HardwareInfo` stands for — so the three views, which
 * still take a `HardwareInfo`, read {@link availableDevices} like everything
 * else. `null` (no probe yet) stays "no inventory". Removed with the slots
 * once the consumers hold the inventory itself.
 */
export function hostFactsOfHardware(hw: HardwareInfo | null): HostFacts {
  if (hw === null) return { inventory: null, installed: NO_COMPONENTS }
  return {
    inventory: {
      platform: hw.platform,
      arch: hw.arch,
      units: [...slotUnits(hw), ...coralUnits(hw)],
      ...(hw.unprobed === true ? { partial: true as const } : {}),
    },
    installed: {
      onnxExecutionProviders: hw.nvidia?.usable === true ? [ONNX_CUDA_EP] : [],
      webgpuAdapter: hw.accelerators?.some((a) => a.deviceKey === WEBGPU_DEVICE_KEY) === true,
    },
  }
}
