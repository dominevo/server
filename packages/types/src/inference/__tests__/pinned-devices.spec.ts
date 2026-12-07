/**
 * An operator pin on a device the table no longer OFFERS (D1137) keeps
 * dispatching while the host still opens it, is never listed as a choice, and
 * a pin on anything the host cannot open stays absent (the existing refusal).
 */
import { describe, expect, it } from 'vitest'
import {
  enumerateInferenceDevices,
  enumerateInferenceDevicesWithPins,
  runtimeDevices,
} from '../runtime-capabilities.js'
import { HOSTS, hardwareOfHost } from './host-fixtures.js'

function hardwareOf(name: string) {
  const host = HOSTS.find((h) => h.name === name)
  if (host === undefined) throw new Error(`fixture ${name} missing`)
  return hardwareOfHost(host)
}

const keys = (list: readonly { readonly key: string }[]): readonly string[] =>
  list.map((d) => d.key)

describe('pinned devices', () => {
  it('an Intel iGPU node does not offer openvino:cpu, but a pin on it keeps dispatching', () => {
    const hw = hardwareOf('intel-igpu-dri')
    expect(keys(enumerateInferenceDevices(hw))).not.toContain('openvino:cpu')
    expect(keys(enumerateInferenceDevicesWithPins(hw, ['openvino:cpu']))).toContain('openvino:cpu')
  })

  it('a pinned device is never listed as a choice', () => {
    const hw = hardwareOf('intel-igpu-dri')
    expect(runtimeDevices('openvino', hw).map((d) => d.value)).not.toContain('cpu')
  })

  it('a pin the host cannot open stays absent', () => {
    const arm = hardwareOf('linux-arm64')
    expect(keys(enumerateInferenceDevicesWithPins(arm, ['openvino:cpu']))).toEqual(['cpu'])
    const iGpu = hardwareOf('intel-igpu-dri')
    expect(keys(enumerateInferenceDevicesWithPins(iGpu, ['openvino:npu', 'edgetpu:usb']))).toEqual(
      keys(enumerateInferenceDevices(iGpu)),
    )
  })

  it('a device already offered is not duplicated by its pin', () => {
    const hw = hardwareOf('intel-no-dri')
    expect(keys(enumerateInferenceDevicesWithPins(hw, ['openvino:cpu']))).toEqual(
      keys(enumerateInferenceDevices(hw)),
    )
  })
})
