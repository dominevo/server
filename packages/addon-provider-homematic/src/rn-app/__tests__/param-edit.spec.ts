import { describe, expect, it } from 'vitest'
import { ValueParamSchema, type ValueParam } from '../../ccu/ccu-schemas.js'
import { asEditable, parseEdit, parseValueEdit } from '../../ui/param-edit.js'

function param(over: Partial<ValueParam>): ValueParam {
  return ValueParamSchema.parse({
    parameter: 'LEVEL',
    type: 'FLOAT',
    min: null,
    max: null,
    unit: null,
    valueList: null,
    writable: true,
    readable: true,
    value: null,
    ...over,
  })
}

describe('parseEdit', () => {
  it('passes a boolean through', () => {
    expect(parseEdit(param({ type: 'BOOL' }), true)).toBe(true)
  })
  it('turns a number field into a number, and an empty or invalid one into undefined', () => {
    expect(parseEdit(param({ type: 'INTEGER' }), '12')).toBe(12)
    expect(parseEdit(param({ type: 'FLOAT' }), '0.5')).toBe(0.5)
    expect(parseEdit(param({ type: 'FLOAT' }), '  ')).toBeUndefined()
    expect(parseEdit(param({ type: 'FLOAT' }), 'abc')).toBeUndefined()
  })
  it('keeps text as it is', () => {
    expect(parseEdit(param({ type: 'STRING' }), 'hello')).toBe('hello')
  })
})

describe('enum values', () => {
  const enumParam = param({ type: 'ENUM', valueList: ['OFF', 'ON', 'AUTO'], value: 2 })

  it('shows the label the index stands for', () => {
    expect(asEditable(enumParam).value).toBe('AUTO')
  })
  it('leaves a non-enum or unlisted index alone', () => {
    const plain = param({ value: 3 })
    expect(asEditable(plain)).toBe(plain)
    expect(asEditable(param({ type: 'ENUM', valueList: ['A'], value: 5 })).value).toBeNull()
  })
  it('sends the index of an edited label, and nothing for an unknown label', () => {
    expect(parseValueEdit(enumParam, 'ON')).toBe(1)
    expect(parseValueEdit(enumParam, 'NOPE')).toBeUndefined()
  })
  it('falls back to the plain parsing for other types', () => {
    expect(parseValueEdit(param({ type: 'INTEGER' }), '7')).toBe(7)
  })
})
