/** Input helpers (planning#982): every variant compiles with no members and refuses a bad write by name. */
import { describe, expect, it } from 'vitest'
import { controlCapability } from '../../../capabilities/control.cap.js'
import { lockControlCapability } from '../../../capabilities/lock-control.cap.js'
import { switchCapability } from '../../../capabilities/switch.cap.js'
import type { CapabilityDefinition } from '../../../capabilities/capability-definition.js'
import { DeviceRole, DeviceType } from '../../../device/device-type.js'
import { CompositionSchema } from '../../composition.js'
import { planComposition } from '../../validate-composition.js'
import { compileHelper } from '../compile.js'
import {
  checkInputValue,
  initialInputValue,
  inputSlice,
  selectStep,
  storedInputValue,
  type InputHelperSpec,
  type SelectInputSpec,
} from '../input.js'
import { HelperSpecSchema, helperMembers } from '../spec.js'

const SPECS: readonly InputHelperSpec[] = [
  { kind: 'input', variant: 'toggle', initial: true },
  { kind: 'input', variant: 'number', min: 0, max: 10, step: 0.5, unit: 'h' },
  {
    kind: 'input',
    variant: 'select',
    options: ['fan', 'stove'],
    initial: 'stove',
  },
  { kind: 'input', variant: 'text', maxLength: 5 },
  { kind: 'input', variant: 'datetime', mode: 'date' },
]

const lookup = (name: string): CapabilityDefinition | null =>
  [switchCapability, controlCapability, lockControlCapability].find((cap) => cap.name === name) ??
  null

describe('input helper spec', () => {
  it.each(SPECS)('parses $variant and has no members', (spec) => {
    expect(HelperSpecSchema.parse(spec)).toEqual(spec)
    expect(helperMembers(spec)).toEqual([])
  })

  it.each(SPECS)('compiles $variant with no source and plans clean', (spec) => {
    const compiled = compileHelper(spec)
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.problems))
    expect(CompositionSchema.parse(compiled.composition).helper).toEqual(spec)
    expect(planComposition(compiled.composition, lookup).problems).toEqual([])
  })

  it('maps each variant to its device type, role and cap', () => {
    const shapes = SPECS.map((spec) => {
      const compiled = compileHelper(spec)
      if (!compiled.ok) throw new Error('refused')
      const target = compiled.composition.target
      return [
        target.kind === 'new' ? target.type : null,
        target.kind === 'new' ? target.role : null,
        compiled.composition.features[0]?.cap,
      ]
    })
    expect(shapes).toEqual([
      [DeviceType.Switch, DeviceRole.BinaryHelper, 'switch'],
      [DeviceType.Control, DeviceRole.NumericControl, 'control'],
      [DeviceType.Control, DeviceRole.SelectControl, 'control'],
      [DeviceType.Control, DeviceRole.TextControl, 'control'],
      [DeviceType.Control, DeviceRole.DateTimeControl, 'control'],
    ])
  })

  it('refuses an inverted range and an initial outside it', () => {
    expect(
      compileHelper({
        kind: 'input',
        variant: 'number',
        min: 5,
        max: 5,
        step: 1,
      }).ok,
    ).toBe(false)
    expect(
      compileHelper({
        kind: 'input',
        variant: 'select',
        options: ['a'],
        initial: 'b',
      }).ok,
    ).toBe(false)
  })
})

describe('checkInputValue refuses by name', () => {
  const number: InputHelperSpec = {
    kind: 'input',
    variant: 'number',
    min: 0,
    max: 10,
    step: 0.5,
  }
  const select: SelectInputSpec = {
    kind: 'input',
    variant: 'select',
    options: ['fan', 'stove'],
    initial: 'stove',
  }
  const text: InputHelperSpec = {
    kind: 'input',
    variant: 'text',
    maxLength: 5,
  }
  const datetime: InputHelperSpec = {
    kind: 'input',
    variant: 'datetime',
    mode: 'date',
  }
  it('names each refusal', () => {
    expect(checkInputValue(number, 11)?.code).toBe('out-of-range')
    expect(checkInputValue(number, 5)).toBeNull()
    expect(checkInputValue(select, 'oven')?.code).toBe('not-an-option')
    expect(checkInputValue(text, 'toolong')?.code).toBe('too-long')
    expect(checkInputValue(datetime, '2026-02-30')?.code).toBe('malformed-datetime')
    expect(checkInputValue(datetime, '2026-02-28')).toBeNull()
    expect(checkInputValue(number, 'x')?.code).toBe('wrong-kind')
  })
  it('seeds the slice from the value, else the initial', () => {
    expect(initialInputValue(select)).toBe('stove')
    expect(inputSlice(select, 'fan', 1)).toMatchObject({
      kind: 'select',
      value: 'fan',
    })
    expect(storedInputValue(select, 'oven')).toBeNull()
    expect(storedInputValue(select, 'fan')).toBe('fan')
  })
  it('steps a select', () => {
    const spec = select
    expect(selectStep(spec, 'stove', 'next', true)).toBe('fan')
    expect(selectStep(spec, 'stove', 'next', false)).toBeNull()
    expect(selectStep(spec, 'fan', 'previous', false)).toBeNull()
  })
})

describe('the input exemption covers only the own cap of the helper', () => {
  it('still runs the normal checks on any other feature of the block', () => {
    const compiled = compileHelper({ kind: 'input', variant: 'toggle', initial: false })
    if (!compiled.ok) throw new Error('refused')
    const extra = {
      ...compiled.composition,
      features: [
        ...compiled.composition.features,
        { kind: 'fields' as const, cap: 'lock-control', fields: {} },
      ],
    }
    const problems = planComposition(extra, lookup).problems
    expect(problems.filter((p) => p.path.startsWith('features[0]'))).toEqual([])
    expect(problems).toContainEqual(
      expect.objectContaining({ code: 'missing-field', path: 'features[1].fields.state' }),
    )
    expect(problems).toContainEqual(
      expect.objectContaining({ code: 'has-commands', path: 'features[1].cap' }),
    )
  })
})
