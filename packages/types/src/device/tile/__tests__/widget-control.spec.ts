import { describe, expect, it } from 'vitest'
import { WidgetCommandSchema, WidgetControlSchema } from '../widget-control.js'

const run = { ref: { kind: 'device', deviceId: 7 }, action: 'turnOff' }

describe('WidgetCommand', () => {
  it('parses a device ref and an action ref, with every operand kind', () => {
    expect(WidgetCommandSchema.safeParse(run).success).toBe(true)
    expect(
      WidgetCommandSchema.safeParse({ ref: { kind: 'action', actionId: 'a1' }, action: 'run' })
        .success,
    ).toBe(true)
    for (const operand of [
      { kind: 'none' },
      { kind: 'number', value: 1.5 },
      { kind: 'text', value: 'x' },
      { kind: 'step', value: -2 },
    ]) {
      expect(WidgetCommandSchema.safeParse({ ...run, operand, guarded: true }).success).toBe(true)
    }
    expect(
      WidgetCommandSchema.safeParse({ ...run, operand: { kind: 'step', value: 1.5 } }).success,
    ).toBe(false)
  })

  it('has no slot and no top-level deviceId: the viewer stamps the first, the ref carries the second', () => {
    const parsed = WidgetCommandSchema.parse({ ...run, slot: 'hub-1', deviceId: 3 })
    expect(Object.keys(parsed).toSorted()).toEqual(['action', 'ref'])
  })

  it('refuses device.open on an action ref, accepts it on a device ref', () => {
    expect(
      WidgetCommandSchema.safeParse({
        ref: { kind: 'action', actionId: 'a' },
        action: 'device.open',
      }).success,
    ).toBe(false)
    expect(WidgetCommandSchema.safeParse({ ...run, action: 'device.open' }).success).toBe(true)
  })
})

describe('WidgetControl', () => {
  const button = { id: 'on', icon: 'power', label: 'On', command: run }

  it('parses buttons, a stepper and chips', () => {
    expect(WidgetControlSchema.safeParse({ kind: 'buttons', buttons: [button] }).success).toBe(true)
    expect(
      WidgetControlSchema.safeParse({ kind: 'stepper', minus: button, value: '60%', plus: button })
        .success,
    ).toBe(true)
    expect(
      WidgetControlSchema.safeParse({ kind: 'chips', chips: [button], selected: 'on' }).success,
    ).toBe(true)
    expect(WidgetControlSchema.safeParse({ kind: 'chips', chips: [{ id: 'x' }] }).success).toBe(
      true,
    )
  })

  it('refuses an unknown kind and a stepper without a value', () => {
    expect(WidgetControlSchema.safeParse({ kind: 'dial' }).success).toBe(false)
    expect(
      WidgetControlSchema.safeParse({ kind: 'stepper', minus: button, plus: button }).success,
    ).toBe(false)
  })

  it('never carries a slot, even when sent one', () => {
    const parsed = WidgetControlSchema.parse({
      kind: 'buttons',
      buttons: [{ id: 'a', command: { ...run, slot: 'hub-1' } }],
    })
    expect(JSON.stringify(parsed)).not.toContain('slot')
  })
})
