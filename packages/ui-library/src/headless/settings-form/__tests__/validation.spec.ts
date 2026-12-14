import type { ConfigField } from '@dominevo/types'
import { SECRET_CLEAR } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { extractValues } from '../schema'
import { DEVICE_AGGREGATE_FIXTURE } from '../fixtures'
import { blocksSave, validateField, validateKeys } from '../validation'

const number: ConfigField = {
  type: 'number',
  key: 'n',
  label: 'N',
  min: 1,
  max: 10,
}

describe('validateField', () => {
  it('bounds a number and a slider', () => {
    expect(validateField(number, 0)).toEqual({ code: 'below-min', limit: 1 })
    expect(validateField(number, 11)).toEqual({ code: 'above-max', limit: 10 })
    expect(validateField(number, 5)).toBeNull()
    expect(validateField(number, 'x')).toEqual({ code: 'not-a-number' })
    expect(validateField({ type: 'slider', key: 's', label: 'S', min: 0, max: 5 }, 6)).toEqual({
      code: 'above-max',
      limit: 5,
    })
  })

  it('requires a value only where the field says so', () => {
    expect(validateField({ type: 'text', key: 't', label: 'T', required: true }, '')).toEqual({
      code: 'required',
    })
    expect(validateField({ type: 'text', key: 't', label: 'T' }, '')).toBeNull()
    expect(
      validateField({ type: 'password', key: 'p', label: 'P', required: true }, SECRET_CLEAR),
    ).toEqual({
      code: 'required',
    })
  })

  it('checks select membership unless the options come from elsewhere', () => {
    const select: ConfigField = {
      type: 'select',
      key: 's',
      label: 'S',
      options: [{ value: 'a', label: 'A' }],
    }
    expect(validateField(select, 'b')).toEqual({ code: 'not-in-options' })
    expect(validateField(select, 'a')).toBeNull()
    const live: ConfigField = {
      type: 'select',
      key: 's',
      label: 'S',
      options: [{ value: 'a', label: 'A' }],
      optionsFrom: 'live',
    }
    expect(validateField(live, 'b')).toBeNull()
  })

  it('does not validate what carries no value', () => {
    expect(
      validateField({ type: 'info', key: 'i', label: 'I', content: 'x' }, undefined),
    ).toBeNull()
  })
})

describe('validateKeys', () => {
  it('judges only the asked keys, inside groups too', () => {
    const fields: readonly ConfigField[] = [
      { type: 'group', key: 'g', label: 'G', fields: [number] },
      { type: 'text', key: 'name', label: 'Name', required: true },
    ]
    expect(validateKeys(fields, { n: 99, name: '' }, ['n'])).toEqual({
      n: { code: 'above-max', limit: 10 },
    })
  })
})

describe('blocksSave', () => {
  it('blocks only on rules the schema declares', () => {
    const text: ConfigField = { type: 'text', key: 't', label: 'T', pattern: '^[a-z]+$' }
    const error = validateField(text, 'ABC')
    expect(error).toEqual({ code: 'pattern-mismatch' })
    expect(error !== null && blocksSave(text, error)).toBe(true)
    expect(validateField({ ...text, pattern: '(' }, 'ABC')).toBeNull()
    const free: ConfigField = { type: 'number', key: 'n', label: 'N' }
    expect(blocksSave(free, { code: 'not-a-number' })).toBe(false)
    expect(blocksSave(number, { code: 'not-a-number' })).toBe(true)
    expect(blocksSave(number, { code: 'not-in-options' })).toBe(false)
  })

  it('blocks no stored value of the shared fixture', () => {
    const fields = DEVICE_AGGREGATE_FIXTURE.sections.flatMap((s) => s.fields)
    const values = extractValues(DEVICE_AGGREGATE_FIXTURE)
    expect(validateKeys(fields, values, Object.keys(values), 'blocking')).toEqual({})
  })
})
