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
  RUNTIME_SUPPORT,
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

function unitMatches(unit: ComputeUnit, spec: UnitSpec): boolean {
  if (unit.kind !== spec.kind) return false
  if (spec.vendor !== undefined && unit.vendor !== spec.vendor) return false
  return spec.presence === 'any' || unit.openable
}

function present(inventory: ComputeInventory | null, spec: UnitSpec): boolean {
  return inventory?.units.some((u) => unitMatches(u, spec)) ?? false
}

function holds(
  condition: HostCondition,
  inventory: ComputeInventory | null,
  installed: InstalledComponents,
): boolean {
  if (condition.needsNo?.some((spec) => present(inventory, spec)) === true) return false
  const readsHost =
    condition.knownHost !== undefined ||
    condition.platform !== undefined ||
    condition.notPlatform !== undefined ||
    condition.arch !== undefined ||
    condition.needs !== undefined ||
    condition.needsAny !== undefined ||
    condition.onnxProvider !== undefined
  if (inventory === null) return !readsHost
  if (condition.platform !== undefined && !condition.platform.includes(inventory.platform))
    return false
  if (condition.notPlatform?.includes(inventory.platform) === true) return false
  if (condition.arch !== undefined && condition.arch !== inventory.arch) return false
  if (condition.needs?.some((spec) => !present(inventory, spec)) === true) return false
  if (
    condition.needsAny !== undefined &&
    !condition.needsAny.some((spec) => present(inventory, spec))
  )
    return false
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
  const runtimes = RUNTIME_SUPPORT.filter((r) => holds(r.when, inventory, installed)).map(
    (r) => r.runtime,
  )
  const devices: AvailableDevice[] = []
  for (const rule of DEVICE_RULES) {
    if (!holds(rule.when, inventory, installed)) continue
    if ('perCoralUnit' in rule) {
      const units = coralUsableUnits(coralInfoFromUnits(inventory?.units ?? []))
      for (const unit of units) {
        devices.push({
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
    devices.push({ ruleId: rule.id, runtime: rule.runtime, ui, dispatch })
  }
  return { runtimes, devices }
}

// ---------------------------------------------------------------------------
// The bridge from the legacy HardwareInfo slots
// ---------------------------------------------------------------------------

export interface HostFacts {
  readonly inventory: ComputeInventory | null
  readonly installed: InstalledComponents
}

const NO_COMPONENTS: InstalledComponents = { onnxExecutionProviders: [] }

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
  if (hw.gpu != null)
    units.push({
      id: `gpu:${hw.gpu.type}`,
      kind: 'gpu',
      vendor: slotVendor(hw.gpu.type),
      model: hw.gpu.name,
      openable: true,
      evidence: 'HardwareInfo.gpu',
    })
  if (hw.nvidia != null && hw.gpu?.type !== 'nvidia')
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
    },
    installed: {
      onnxExecutionProviders: hw.nvidia?.usable === true ? [ONNX_CUDA_EP] : [],
    },
  }
}
