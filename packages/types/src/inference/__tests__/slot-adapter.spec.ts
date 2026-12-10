/**
 * The compat boundary (D1137): a node that reports only an inventory, and a
 * node that reports only legacy slots, get the same devices. Every reader
 * outside `available-devices.ts` asks the units.
 */
import { describe, expect, it } from 'vitest'
import type { ComputeInventory, ComputeUnit } from '../compute-inventory.js'
import {
  hardwareInfoOfSlots,
  hasUnit,
  hostFactsOfSlots,
  unitsOfSlots,
} from '../available-devices.js'
import { enumerateInferenceDevices, supportedRuntimes } from '../runtime-capabilities.js'

const CPU: ComputeUnit = {
  id: 'cpu',
  kind: 'cpu',
  vendor: 'unknown',
  openable: true,
  evidence: 'probe',
}
const INTEL_GPU: ComputeUnit = {
  id: 'gpu:renderD128',
  kind: 'gpu',
  vendor: 'intel',
  model: 'Intel UHD',
  openable: true,
  evidence: 'probe',
}
const INVENTORY: ComputeInventory = { platform: 'linux', arch: 'x64', units: [CPU, INTEL_GPU] }
const HOST = { platform: 'linux', arch: 'x64' }

describe('slot adapter', () => {
  it('a node with only an inventory (no slots) gets the openvino iGPU device', () => {
    const hw = hardwareInfoOfSlots({ inventory: INVENTORY }, HOST)
    expect(supportedRuntimes(hw)).toContain('openvino')
    expect(enumerateInferenceDevices(hw).map((d) => d.key)).toContain('openvino:gpu')
  })

  it('an inventory wins over slots that disagree with it', () => {
    const units = unitsOfSlots({
      inventory: INVENTORY,
      gpu: { type: 'amd' },
      npu: { type: 'intel-npu' },
    })
    expect(hasUnit(units, 'gpu', 'intel')).toBe(true)
    expect(hasUnit(units, 'gpu', 'amd')).toBe(false)
    expect(hasUnit(units, 'npu')).toBe(false)
  })

  it('legacy slots and the equivalent inventory give the same device keys', () => {
    const fromSlots = hardwareInfoOfSlots(
      { gpu: { type: 'intel', name: 'Intel UHD' }, npu: null },
      HOST,
    )
    const fromUnits = hardwareInfoOfSlots({ inventory: INVENTORY }, HOST)
    const keys = (hw: typeof fromSlots): readonly string[] =>
      enumerateInferenceDevices(hw).map((d) => d.key)
    expect(keys(fromUnits)).toEqual(keys(fromSlots))
  })

  it('no answer yet is a partial inventory, never "none found"', () => {
    expect(hostFactsOfSlots(null, HOST).inventory?.partial).toBe(true)
    expect(
      hostFactsOfSlots({ inventory: { ...INVENTORY, partial: true } }, HOST).inventory?.partial,
    ).toBe(true)
  })
})
