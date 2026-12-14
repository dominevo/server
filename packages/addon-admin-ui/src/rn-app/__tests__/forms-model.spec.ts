/**
 * The rules the Admin app owns on top of the shared settings-form engine: what a phone sheet can
 * draw of a form, how a kit field's text becomes a value, and what a sheet sends. What a field IS
 * (hidden, editable, read-only) and whether a value breaks a rule are the engine's, specified there.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { isSecretClear } from '@dominevo/types'
import {
  FIELD_KIND_TRAITS as ENGINE_TRAITS,
  instanceWriter,
  planSettingsForm,
} from '@dominevo/ui-library/headless'
import { describe, expect, it } from 'vitest'
import {
  parseSettingsSchema,
  secretIsSet,
  startValues,
  type FormValues,
} from '../forms/form-schema.js'
import {
  NATIVE_FIELD_WIDGETS,
  SECRET_CLEAR,
  secretValue,
  textOf,
  textProblem,
  valueOf,
  type FieldDrawing,
} from '../forms/native-fields.js'
import {
  changedOnly,
  deferAll,
  isInputField,
  leftOutOf,
  ruleWording,
  sheetPlan,
  shownValues,
  type SheetPlan,
} from '../forms/sheet-model.js'
import { RAW_FORM } from './integrations-fixtures.js'

function schemaOf(raw: unknown): ConfigUISchemaWithValues {
  const schema = parseSettingsSchema(raw)
  if (schema === null) throw new Error('the fixture is not a form')
  return schema
}

function formOf(fields: readonly unknown[]): ConfigUISchemaWithValues {
  return schemaOf({ sections: [{ id: 's', title: 'S', fields }] })
}

interface Caller {
  readonly isAdmin?: boolean
  readonly sectionIds?: readonly string[]
}

function sheetOf(
  schema: ConfigUISchemaWithValues,
  values: FormValues,
  caller: Caller = {},
): SheetPlan {
  const plan = planSettingsForm(schema, values, {
    registry: NATIVE_FIELD_WIDGETS,
    isAdmin: caller.isAdmin ?? true,
  })
  return sheetPlan(plan, schema, values, caller.sectionIds)
}

function drawn(sheet: SheetPlan): readonly string[] {
  return sheet.fields.map((field) => {
    const { drawing } = field
    const widget = drawing.kind === 'info' ? 'info' : `${drawing.kind}:${drawing.widget}`
    return `${field.id}=${widget}`
  })
}

function inputOf(sheet: SheetPlan, id: string): Extract<FieldDrawing, { kind: 'input' }> {
  const field = sheet.fields.filter(isInputField).find((candidate) => candidate.id === id)
  if (field === undefined) throw new Error(`${id} is not an input of the sheet`)
  return field.drawing
}

const FORM = schemaOf(RAW_FORM)
const START = startValues(FORM, {})

describe('a form at the wire boundary', () => {
  it('an answer that is not a form is refused, a form with no field is a form', () => {
    expect(parseSettingsSchema(null)).toBeNull()
    expect(parseSettingsSchema({ sections: 'x' })).toBeNull()
    expect(
      parseSettingsSchema({ sections: [{ id: 's', fields: [{ key: 'untyped' }] }] }),
    ).toBeNull()
    expect(parseSettingsSchema({ sections: [{ id: 's', fields: [{ type: 'text' }] }] })).toBeNull()
    expect(
      parseSettingsSchema({ sections: [{ id: 's', fields: [{ type: 'group', key: 'g' }] }] }),
    ).toBeNull()
    expect(parseSettingsSchema({ sections: [] })).toEqual({ sections: [] })
  })

  it('a divider and a text need no key; a field kind this build does not know is still a form', () => {
    const raw = {
      sections: [
        {
          id: 's',
          title: 'S',
          fields: [{ type: 'separator' }, { type: 'hologram', key: 'h', label: 'Hologram' }],
        },
      ],
    }
    expect(parseSettingsSchema(raw)).toEqual(raw)
  })

  it('starts from the stored value, else the value served inline, else the default', () => {
    const form = formOf([
      { type: 'text', key: 'a', label: 'A', default: 'dflt', value: 'inline' },
      { type: 'text', key: 'b', label: 'B', default: 'dflt' },
      { type: 'text', key: 'c', label: 'C' },
    ])
    expect(startValues(form, { a: 'stored' })).toEqual({ a: 'stored', b: 'dflt' })
    expect(startValues(form, {})).toEqual({ a: 'inline', b: 'dflt' })
  })

  it('a secret never has a value: only whether the hub holds one', () => {
    const view = { $secret: 'ref', v: 1, set: true }
    const start = startValues(FORM, { password: view, token: 'plain-by-mistake' })
    expect(start.password).toEqual(view)
    expect(secretIsSet(start.password)).toBe(true)
    // A text where a view belongs is not carried, from the record or from the form itself.
    expect('token' in start).toBe(false)
    const inline = formOf([
      { type: 'password', key: 'p', label: 'P', value: 'leaked', default: 'd' },
    ])
    expect(startValues(inline, {})).toEqual({})
    expect(secretIsSet(undefined)).toBe(false)
  })

  it('a field in a group or a sub-tab starts like any other', () => {
    const form = formOf([
      {
        type: 'sub-tabs',
        key: 'tabs',
        label: 'Tabs',
        tabs: [
          { id: 't', label: 'T', fields: [{ type: 'number', key: 'n', label: 'N', default: 3 }] },
        ],
      },
    ])
    expect(startValues(form, {})).toEqual({ n: 3 })
  })
})

describe('what a sheet draws of a plan', () => {
  it('draws text, numbers, long text, secrets, switches and closed choices, groups flattened', () => {
    expect(drawn(sheetOf(FORM, START))).toEqual([
      'host=input:text',
      'port=input:number',
      'password=input:secret',
      'secure=input:boolean',
      'transport=input:select',
      'notes=input:multiline',
      'token=input:secret',
    ])
  })

  it('counts an input it cannot draw instead of dropping it, and ignores a divider', () => {
    expect(sheetOf(FORM, START).leftOut).toEqual([
      { key: 'labels', label: 'Labels', blocking: false },
    ])
  })

  it('a field whose condition does not hold is not in the sheet, and comes back when it does', () => {
    expect(drawn(sheetOf(FORM, START))).not.toContain('proxy=input:text')
    expect(drawn(sheetOf(FORM, { ...START, secure: false }))).toContain('proxy=input:text')
  })

  it('a choice is drawn only when its options are closed and whole', () => {
    const options = [{ value: 'a', label: 'A' }]
    const form = formOf([
      { type: 'select', key: 'closed', label: 'Closed', options: [{ value: 'a' }] },
      { type: 'select', key: 'empty', label: 'Empty', options: [] },
      { type: 'select', key: 'fetched', label: 'Fetched', options, optionsFrom: { cap: 'x' } },
      { type: 'select', key: 'derived', label: 'Derived', options, dependsOn: ['closed'] },
      { type: 'select', key: 'numeric', label: 'Numeric', options: [{ value: 1, label: 'One' }] },
    ])
    const sheet = sheetOf(form, {})
    expect(drawn(sheet)).toEqual(['closed=input:select'])
    // An option with no label is named by its value.
    expect(inputOf(sheet, 'closed').options).toEqual([{ value: 'a', label: 'a' }])
    expect(sheet.leftOut.map((field) => field.key)).toEqual([
      'empty',
      'fetched',
      'derived',
      'numeric',
    ])
  })

  it('a JSON area, a list of texts and a kind this build does not know are left out, by name', () => {
    const form = formOf([
      { type: 'textarea', key: 'json', label: 'Json', isJson: true },
      { type: 'text', key: 'many', label: 'Many', multiple: {} },
      { type: 'hologram', key: 'holo', label: 'Hologram' },
      { type: 'button', key: 'press', label: 'Press' },
    ])
    const sheet = sheetOf(form, {})
    expect(sheet.fields).toEqual([])
    // A button holds no value: nothing of the form is missing without it.
    expect(sheet.leftOut.map((field) => field.label)).toEqual(['Json', 'Many', 'Hologram'])
  })

  it('a field the form or the role makes read-only is shown, never an input', () => {
    const form = formOf([
      { type: 'text', key: 'locked', label: 'Locked', readonlyField: true },
      { type: 'boolean', key: 'admins', label: 'Admins', minRole: 'admin' },
      { type: 'number', key: 'off', label: 'Off', disabled: true },
    ])
    expect(drawn(sheetOf(form, {}, { isAdmin: false }))).toEqual([
      'locked=readOnly:text',
      'admins=readOnly:boolean',
      'off=readOnly:number',
    ])
    expect(drawn(sheetOf(form, {}, { isAdmin: true }))).toEqual([
      'locked=readOnly:text',
      'admins=input:boolean',
      'off=readOnly:number',
    ])
  })

  it("draws the form's own text as a note, with an id of its own; markup is not drawn as text", () => {
    const form = formOf([
      { type: 'info', label: 'About', content: 'Read this first.' },
      { type: 'info', key: 'html', label: 'Html', content: '<b>x</b>', format: 'html' },
    ])
    const sheet = sheetOf(form, {})
    expect(sheet.fields.map((field) => [field.id, field.drawing])).toEqual([
      ['note:s/0', { kind: 'info', text: 'Read this first.' }],
    ])
  })

  it('an undrawn input blocks a create only when it is required, editable and holds nothing', () => {
    const form = formOf([
      { type: 'tags', key: 'need', label: 'Need', required: true },
      { type: 'tags', key: 'has', label: 'Has', required: true },
      { type: 'tags', key: 'optional', label: 'Optional' },
    ])
    expect(leftOutOf(form, { has: ['x'] }, { isAdmin: true })).toEqual([
      { key: 'need', label: 'Need', blocking: true },
      { key: 'has', label: 'Has', blocking: false },
      { key: 'optional', label: 'Optional', blocking: false },
    ])
  })

  it('a sheet limited to some sections still resolves a condition against the whole form', () => {
    const form = schemaOf({
      sections: [
        { id: 'a', title: 'A', fields: [{ type: 'boolean', key: 'on', label: 'On' }] },
        { id: 'b', title: 'B', fields: [{ type: 'text', key: 'x', label: 'X' }] },
      ],
    })
    expect(drawn(sheetOf(form, {}, { sectionIds: ['b'] }))).toEqual(['x=input:text'])
    expect(drawn(sheetOf(form, {}, { sectionIds: [] }))).toEqual([])
  })

  it('every kind the app registers is a kind of the form language', () => {
    expect(Object.keys(NATIVE_FIELD_WIDGETS).filter((kind) => !(kind in ENGINE_TRAITS))).toEqual([])
  })
})

describe('the text of a kit field and the value it stands for', () => {
  it('a switch shows on or off for a value, and nothing when there is none', () => {
    expect([true, false, undefined, null, 'true'].map((value) => textOf('boolean', value))).toEqual(
      ['true', 'false', '', '', 'true'],
    )
  })

  it('a number is a number, a comma is a decimal point, and an emptied number is null', () => {
    expect(valueOf('number', ' 8,5 ')).toBe(8.5)
    expect(valueOf('number', '')).toBeNull()
    expect(textOf('number', 443)).toBe('443')
  })

  it('an emptied switch is no value at all; an emptied choice is the empty text, as the web sends it', () => {
    expect(valueOf('boolean', 'true')).toBe(true)
    expect(valueOf('boolean', 'false')).toBe(false)
    expect(valueOf('boolean', '')).toBeUndefined()
    expect(valueOf('select', '')).toBe('')
  })

  it('a secret shows nothing, whatever is stored', () => {
    expect(textOf('secret', { $secret: 'ref', v: 1, set: true })).toBe('')
    expect(textOf('secret', 'plain')).toBe('')
  })

  it('a switch or a choice typed as free text by an older host is checked', () => {
    const sheet = sheetOf(FORM, START)
    const secure = inputOf(sheet, 'secure')
    const transport = inputOf(sheet, 'transport')
    expect(textProblem(secure, 'yes', 'true')).toBe('notABoolean')
    expect(textProblem(secure, 'false', 'true')).toBeNull()
    expect(textProblem(secure, '', 'true')).toBeNull()
    expect(textProblem(transport, 'carrier pigeon', 'tcp')).toBe('notAChoice')
    expect(textProblem(transport, 'udp', 'tcp')).toBeNull()
    expect(textProblem(inputOf(sheet, 'port'), '44x', '443')).toBe('notANumber')
  })

  it('a stored choice older than the option list is not a typed one: it does not stop a Save', () => {
    const transport = inputOf(sheetOf(FORM, START), 'transport')
    expect(textProblem(transport, 'serial', 'serial')).toBeNull()
  })

  it('a secret is replaced, cleared or kept, never echoed; an empty replacement is a keep', () => {
    const held = { $secret: 'ref', v: 1, set: true }
    expect(secretValue(undefined, held)).toBe(held)
    expect(secretValue({ kind: 'keep' }, held)).toBe(held)
    expect(secretValue({ kind: 'set', value: 'new' }, held)).toBe('new')
    expect(secretValue({ kind: 'set', value: '' }, held)).toBe(held)
    expect(secretValue({ kind: 'clear' }, held)).toEqual({ $secretClear: true })
  })

  it('the clear instruction is the one the hub reads', () => {
    expect(isSecretClear(SECRET_CLEAR)).toBe(true)
  })
})

describe('what a sheet sends', () => {
  it('a create sends every shown field that holds something, the default included', () => {
    const sheet = sheetOf(FORM, { ...START, host: '10.0.0.7', password: 'pw' })
    expect(shownValues(sheet.fields, { ...START, host: '10.0.0.7', password: 'pw' })).toEqual({
      host: '10.0.0.7',
      port: 443,
      password: 'pw',
      secure: true,
      transport: 'tcp',
    })
  })

  it('a create sends no value for a switch that has none, a hidden field or a stored secret view', () => {
    const form = formOf([
      { type: 'boolean', key: 'flag', label: 'Flag' },
      { type: 'password', key: 'pw', label: 'Pw' },
      { type: 'text', key: 'gone', label: 'Gone', showWhen: { field: 'flag', equals: true } },
      { type: 'text', key: 'locked', label: 'Locked', readonlyField: true },
    ])
    const values = { pw: { $secret: 'ref', v: 1, set: true }, gone: 'typed', locked: 'kept' }
    expect(shownValues(sheetOf(form, values).fields, values)).toEqual({})
  })

  it('an edit typed back to what it was is not written, and a secret left alone never travels', () => {
    const stored = { host: '10.0.0.5', port: 8443, password: { $secret: 'ref', v: 1, set: true } }
    const start = startValues(FORM, stored)
    const writer = changedOnly(instanceWriter({ id: 'int_1', stored }), start)
    expect(
      writer.toCalls({ host: '10.0.0.5', password: start.password, secure: undefined }).calls,
    ).toEqual([])
    expect(writer.toCalls({ host: '10.0.0.9', port: 8443 }).calls).toEqual([
      {
        cap: 'integration-instances',
        method: 'updateInstance',
        input: { id: 'int_1', values: { host: '10.0.0.9' } },
      },
    ])
  })

  it('an emptied field that held nothing is no change; one that held something is', () => {
    const writer = changedOnly(instanceWriter({ id: 'int_1', stored: { notes: 'x' } }), {
      notes: 'x',
    })
    expect(writer.toCalls({ port: null, token: '' }).calls).toEqual([])
    expect(writer.toCalls({ notes: '' }).keysByCall).toEqual([['notes']])
  })

  it('nothing is written on change: a field the web saves at once waits for Save in a sheet', () => {
    const form = schemaOf({
      sections: [
        {
          id: 's',
          title: 'S',
          immediate: true,
          fields: [{ type: 'boolean', key: 'now', label: 'Now', immediate: true }],
        },
      ],
    })
    const deferred = deferAll(form)
    expect(deferred.sections[0]?.immediate).toBe(false)
    expect(deferred.sections[0]?.fields[0]).toMatchObject({ key: 'now', immediate: false })
    // The form it was made from is not touched.
    expect(form.sections[0]?.immediate).toBe(true)
  })

  it('every rule that stops a Save has words; one that never stops it has none', () => {
    expect(ruleWording({ code: 'required' })).toEqual({ key: 'form.required', params: {} })
    expect(ruleWording({ code: 'below-min', limit: 1 })).toEqual({
      key: 'form.tooSmall',
      params: { min: 1 },
    })
    expect(ruleWording({ code: 'above-max', limit: 9 })?.params).toEqual({ max: 9 })
    expect(ruleWording({ code: 'too-long', limit: 4 })?.key).toBe('form.tooLong')
    expect(ruleWording({ code: 'pattern-mismatch' })?.key).toBe('form.patternMismatch')
    expect(ruleWording({ code: 'not-a-number' })?.key).toBe('form.notANumber')
    expect(ruleWording({ code: 'not-in-options' })).toBeNull()
  })
})
