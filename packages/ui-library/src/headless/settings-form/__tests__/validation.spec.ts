import type { ConfigField } from '@dominevo/types'
import { SECRET_CLEAR } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { validateField, validateKeys } from '../validation'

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
