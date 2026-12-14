/**
 * An integration's sheet is its provider's form plus the record's name. The name is the app's: it is
 * not a field of the form, and it travels beside the changed values in the one `updateInstance` call.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { parseSettingsSchema } from '../forms/form-schema.js'
import {
  INSTANCE_NAME_KEY,
  instanceStart,
  namedInstanceWriter,
  splitInstanceName,
  withInstanceName,
} from '../integrations/instance-form.js'
import { RAW_FORM } from './integrations-fixtures.js'

function formFixture(): ConfigUISchemaWithValues {
  const schema = parseSettingsSchema(RAW_FORM)
  if (schema === null) throw new Error('the fixture is not a form')
  return schema
}

const FORM = formFixture()
const VIEW = { $secret: 'ref', v: 1, set: true }
const STORED = { host: '10.0.0.5', port: 8443, password: VIEW }
const TARGET = { addonId: 'provider-cameras', id: 'int_1', name: 'Cameras', stored: STORED }

describe('the name of an integration in its sheet', () => {
  it('is the first field of the sheet, required, and the form it was added to is not touched', () => {
    const named = withInstanceName(FORM, 'Name')
    expect(named.sections[0]?.fields).toEqual([
      { type: 'text', key: INSTANCE_NAME_KEY, label: 'Name', required: true, value: '' },
    ])
    expect(named.sections.slice(1)).toEqual(FORM.sections)
    expect(FORM.sections.some((section) => section.id === named.sections[0]?.id)).toBe(false)
  })

  it('the sheet starts from the stored values, the defaults and the name; never the on/off switch', () => {
    const start = instanceStart(FORM, { ...STORED, enabled: false }, 'Cameras')
    expect(start).toMatchObject({ host: '10.0.0.5', port: 8443, password: VIEW, secure: true })
    expect(start[INSTANCE_NAME_KEY]).toBe('Cameras')
    expect('enabled' in start).toBe(false)
  })

  it('a create takes the name out of its values, trimmed', () => {
    expect(splitInstanceName({ [INSTANCE_NAME_KEY]: '  Garage ', host: 'h' })).toEqual({
      name: 'Garage',
      values: { host: 'h' },
    })
    expect(splitInstanceName({ host: 'h' }).name).toBe('')
  })
})

describe('what a Save of an integration sends', () => {
  const writer = namedInstanceWriter(TARGET)

  it('one call with the provider, the record and only what changed', () => {
    const plan = writer.toCalls({ host: '10.0.0.9' })
    expect(plan.calls).toEqual([
      {
        cap: 'integration-instances',
        method: 'updateInstance',
        input: { id: 'int_1', addonId: 'provider-cameras', values: { host: '10.0.0.9' } },
      },
    ])
    expect(plan.keysByCall).toEqual([['host']])
  })

  it('a rename travels in the same call, and a failure of it names the name field too', () => {
    const plan = writer.toCalls({ host: '10.0.0.9', [INSTANCE_NAME_KEY]: ' Garage ' })
    expect(plan.calls).toHaveLength(1)
    expect(plan.calls[0]?.input).toEqual({
      id: 'int_1',
      addonId: 'provider-cameras',
      name: 'Garage',
      values: { host: '10.0.0.9' },
    })
    expect(plan.keysByCall).toEqual([['host', INSTANCE_NAME_KEY]])
    const failures = writer.readFailures(plan, [
      { status: 'rejected', reason: new Error('refused') },
    ])
    expect([...failures.keys()].toSorted()).toEqual([INSTANCE_NAME_KEY, 'host'].toSorted())
  })

  it('a rename alone is a call with no values', () => {
    const plan = writer.toCalls({ [INSTANCE_NAME_KEY]: 'Garage' })
    expect(plan.calls[0]?.input).toEqual({
      id: 'int_1',
      addonId: 'provider-cameras',
      name: 'Garage',
      values: {},
    })
    expect(plan.keysByCall).toEqual([[INSTANCE_NAME_KEY]])
  })

  it('a name left as it was, or emptied, is no change and no call', () => {
    expect(writer.toCalls({ [INSTANCE_NAME_KEY]: 'Cameras' }).calls).toEqual([])
    expect(writer.toCalls({ [INSTANCE_NAME_KEY]: '   ' }).calls).toEqual([])
  })

  it('the name is never written as a value of the provider', () => {
    const plan = writer.toCalls({ host: 'h', [INSTANCE_NAME_KEY]: 'Garage' })
    const input = plan.calls[0]?.input
    expect(JSON.stringify(input)).not.toContain(INSTANCE_NAME_KEY)
  })

  it('a new secret is sent as typed, a cleared one as the clear instruction', () => {
    expect(writer.toCalls({ password: 'new' }).calls[0]?.input).toMatchObject({
      values: { password: 'new' },
    })
    expect(writer.toCalls({ password: { $secretClear: true } }).calls[0]?.input).toMatchObject({
      values: { password: { $secretClear: true } },
    })
  })
})
