/** The one rule for a container made of controls (planning#1462), used by several providers. */
import { describe, expect, it } from 'vitest'
import {
  automaticControlFold,
  type ContainerControl,
  type ContainerControlRules,
  controlForms,
  sameControls,
} from '../container-controls.js'
import { DeviceType } from '../device-type.js'

interface Part extends ContainerControl {
  readonly type: DeviceType
  readonly guarded?: boolean
}
const RULES: ContainerControlRules<Part> = {
  typeOf: (part) => part.type,
  same: (a, b) => a.type === b.type,
}
const RELAY: Part = { key: 'relay', type: DeviceType.Switch }
const LAMP: Part = { key: 'lamp', type: DeviceType.Light }

describe('container controls', () => {
  it('only a lone control is taken by itself', () => {
    expect(automaticControlFold([RELAY], RULES)).toEqual({
      type: DeviceType.Switch,
      primaryChildKey: 'relay',
    })
    expect(automaticControlFold([], RULES)).toBeNull()
    expect(automaticControlFold([RELAY, LAMP], RULES)).toBeNull()
  })

  it('a lone control its provider guards is not, and is still a form', () => {
    const rules = { ...RULES, foldsByItself: (part: Part) => part.guarded !== true }
    const gate: Part = { key: 'gate', type: DeviceType.Cover, guarded: true }
    expect(automaticControlFold([gate], rules)).toBeNull()
    expect(automaticControlFold([RELAY], rules)).not.toBeNull()
    expect(controlForms([gate], RULES.typeOf, () => 'Gate')).toEqual([
      { key: 'gate', type: DeviceType.Cover, label: 'Cover' },
    ])
  })

  it('several forms are told apart by name', () => {
    expect(controlForms([RELAY, LAMP], RULES.typeOf, (p) => p.key).map((f) => f.label)).toEqual([
      'Switch, relay',
      'Light, lamp',
    ])
  })

  it('two lists are the same in any order, and not when a control changed or is missing', () => {
    expect(sameControls([RELAY, LAMP], [LAMP, RELAY], RULES.same)).toBe(true)
    expect(sameControls([RELAY], [LAMP], RULES.same)).toBe(false)
    expect(sameControls([RELAY], [{ ...RELAY, type: DeviceType.Light }], RULES.same)).toBe(false)
    expect(sameControls([RELAY], [RELAY, LAMP], RULES.same)).toBe(false)
  })
})
