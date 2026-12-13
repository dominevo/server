import { describe, expect, it } from 'vitest'
import {
  SECRET_CLEAR,
  choiceProblem,
  createValues,
  editPatch,
  initialText,
  leftOut,
  numberProblem,
  parseInstanceForm,
  secretIsSet,
  visibleFields,
  type FormDraft,
  type InstanceForm,
} from '../integrations/instance-form-model.js'
import { RAW_FORM, RAW_INSTANCE } from './integrations-fixtures.js'

function formOf(raw: unknown): InstanceForm {
  const form = parseInstanceForm(raw)
  if (form === null) throw new Error('the fixture did not parse')
  return form
}

const FORM = formOf(RAW_FORM)
const STORED = RAW_INSTANCE.formValues

function draft(over: Partial<FormDraft> = {}): FormDraft {
  return {
    form: FORM,
    stored: STORED,
    text: initialText(FORM, STORED),
    secrets: {},
    ...over,
  }
}

describe('an instance form read for a phone sheet', () => {
  it('draws text, numbers, long text, secrets, switches and closed choices, groups included', () => {
    expect(FORM.fields.map((f) => [f.key, f.kind])).toEqual([
      ['host', 'text'],
      ['port', 'number'],
      ['password', 'secret'],
      ['secure', 'boolean'],
      ['transport', 'select'],
      ['notes', 'multiline'],
      ['token', 'secret'],
      ['proxy', 'text'],
    ])
  })
  it('counts an input it cannot draw instead of dropping it, and ignores a separator', () => {
    expect(FORM.undrawn.map((f) => f.key)).toEqual(['labels'])
  })
  it('an answer that is not a form is refused, a form with no field is a form', () => {
    expect(parseInstanceForm({ sections: 'x' })).toBeNull()
    expect(
      parseInstanceForm({
        sections: [{ id: 'a', fields: [{ key: 'no-type' }] }],
      }),
    ).toBeNull()
    expect(parseInstanceForm({ sections: [] })).toEqual({
      fields: [],
      undrawn: [],
    })
  })
  it('a secret never has a value: only whether the hub holds one', () => {
    expect(FORM.fields.find((f) => f.key === 'password')?.served).toBeUndefined()
    expect('password' in initialText(FORM, STORED)).toBe(false)
    expect(secretIsSet(STORED, 'password')).toBe(true)
    expect(secretIsSet(STORED, 'token')).toBe(false)
    expect(secretIsSet({ password: 'typed-by-mistake' }, 'password')).toBe(false)
  })
  it('a secret served with a value by mistake is still not carried', () => {
    const form = formOf({
      sections: [
        {
          id: 's',
          fields: [{ type: 'password', key: 'p', label: 'P', value: 'hunter2' }],
        },
      ],
    })
    expect(JSON.stringify(form)).not.toContain('hunter2')
  })
  it('shows the stored value, else the default', () => {
    expect(initialText(FORM, STORED)).toMatchObject({
      host: '10.0.0.5',
      port: '443',
    })
    expect(initialText(FORM, {})).toMatchObject({ host: '', port: '443' })
  })
  it('a field whose condition does not hold is not in the form', () => {
    const keys = (stored: Record<string, unknown>): string[] =>
      visibleFields(FORM, stored, {}).map((f) => f.key)
    expect(keys(STORED)).not.toContain('proxy')
    expect(keys({ ...STORED, secure: false })).toContain('proxy')
    // The create form: the switch holds its default (true).
    expect(keys({})).not.toContain('proxy')
  })
  it('a switch flipped in the sheet shows and hides the fields that depend on it', () => {
    const shown = (secure: string): string[] =>
      visibleFields(FORM, STORED, { ...initialText(FORM, STORED), secure }).map((f) => f.key)
    expect(shown('false')).toContain('proxy')
    expect(shown('true')).not.toContain('proxy')
  })
  it('a switch shows on or off for a value, and nothing when there is none', () => {
    const form = formOf({
      sections: [{ id: 's', fields: [{ type: 'boolean', key: 'b', label: 'B' }] }],
    })
    expect(initialText(form, {})).toEqual({ b: '' })
    expect(initialText(form, { b: true })).toEqual({ b: 'true' })
    expect(initialText(form, { b: false })).toEqual({ b: 'false' })
    expect(initialText(form, { b: 'yes' })).toEqual({ b: '' })
    expect(initialText(FORM, {})).toMatchObject({
      secure: 'true',
      transport: 'tcp',
    })
  })
  it('a choice is drawn only when its options are closed and whole', () => {
    const select = (extra: Record<string, unknown>): InstanceForm =>
      formOf({
        sections: [
          {
            id: 's',
            fields: [{ type: 'select', key: 'k', label: 'K', ...extra }],
          },
        ],
      })
    const options = [{ value: 'a', label: 'A' }, { value: 'b' }]
    expect(select({ options }).fields[0]?.choices).toEqual([
      { value: 'a', label: 'A' },
      { value: 'b', label: 'b' },
    ])
    for (const extra of [
      {},
      { options: [] },
      { options: [{ label: 'no value' }] },
      { options, optionsFrom: 'catalog' },
      { options, discoverOptions: { kind: 'x' } },
      { options, dependsOn: { other: 1 } },
      { options, disabled: true },
    ]) {
      const form = select(extra)
      expect([extra, form.fields.length, form.undrawn.map((f) => f.key)]).toEqual([extra, 0, ['k']])
    }
  })
  it('a switch or a choice typed as free text by an older host is checked', () => {
    const field = (key: string): (typeof FORM.fields)[number] => {
      const found = FORM.fields.find((f) => f.key === key)
      if (found === undefined) throw new Error(`no ${key} field`)
      return found
    }
    expect(choiceProblem(field('secure'), 'true')).toBeNull()
    expect(choiceProblem(field('secure'), 'false')).toBeNull()
    expect(choiceProblem(field('secure'), 'yes')).toBe('notABoolean')
    expect(choiceProblem(field('secure'), '')).toBeNull()
    expect(choiceProblem(field('transport'), 'udp')).toBeNull()
    expect(choiceProblem(field('transport'), '')).toBeNull()
    expect(choiceProblem(field('transport'), 'sctp')).toBe('notAChoice')
    expect(choiceProblem(field('host'), 'anything')).toBeNull()
  })
  it('an undrawn input blocks a create only when it is required and holds nothing', () => {
    expect(leftOut(FORM, {}, {}).all.map((f) => f.label)).toEqual(['Labels'])
    expect(leftOut(FORM, {}, {}).blocking).toEqual([])
    const needy = formOf({
      sections: [
        {
          id: 's',
          fields: [
            {
              type: 'device-select',
              key: 'region',
              label: 'Region',
              required: true,
            },
          ],
        },
      ],
    })
    expect(leftOut(needy, {}, {}).blocking.map((f) => f.label)).toEqual(['Region'])
    expect(leftOut(needy, { region: 'eu' }, {}).blocking).toEqual([])
  })
  it('a number is checked against its bounds', () => {
    const port = FORM.fields.find((f) => f.key === 'port')
    if (port === undefined) throw new Error('no port field')
    expect(numberProblem(port, '8080')).toBeNull()
    expect(numberProblem(port, 'abc')).toBe('notANumber')
    expect(numberProblem(port, '0')).toBe('tooSmall')
    expect(numberProblem(port, '70000')).toBe('tooLarge')
  })
})

describe('what a save sends', () => {
  it('an untouched edit sends nothing: a stored secret and an undrawn setting are left alone', () => {
    expect(editPatch(draft())).toEqual({})
  })
  it('an edit sends only what changed, a number as a number', () => {
    const text = {
      ...initialText(FORM, STORED),
      port: '8443',
      notes: 'north wall',
    }
    expect(editPatch(draft({ text }))).toEqual({
      port: 8443,
      notes: 'north wall',
    })
  })
  it('a switch is sent as a boolean and a choice as its value, only when changed', () => {
    const text = {
      ...initialText(FORM, STORED),
      secure: 'false',
      transport: 'udp',
    }
    expect(editPatch(draft({ text }))).toEqual({
      secure: false,
      transport: 'udp',
    })
    expect(editPatch(draft({ text: { ...text, secure: 'true', transport: 'tcp' } }))).toEqual({})
  })
  it('a create sends no value for a switch that has none: the provider default applies', () => {
    const form = formOf({
      sections: [
        {
          id: 's',
          fields: [
            { type: 'boolean', key: 'b', label: 'B' },
            { type: 'boolean', key: 'off', label: 'Off', default: false },
          ],
        },
      ],
    })
    const text = initialText(form, {})
    expect(createValues(draft({ form, stored: {}, text }))).toEqual({ off: false })
    expect(createValues(draft({ form, stored: {}, text: { ...text, b: 'true' } }))).toEqual({
      b: true,
      off: false,
    })
  })
  it('an emptied switch sends nothing; an emptied choice is sent empty, as the web form sends it', () => {
    const text = { ...initialText(FORM, STORED), secure: '', transport: '' }
    expect(editPatch(draft({ text }))).toEqual({ transport: '' })
    expect(createValues(draft({ stored: {}, text }))).not.toHaveProperty('transport')
    expect(createValues(draft({ stored: {}, text }))).not.toHaveProperty('secure')
  })
  it('a secret is replaced, cleared or kept, never echoed', () => {
    expect(editPatch(draft({ secrets: { password: { kind: 'set', value: 'new' } } }))).toEqual({
      password: 'new',
    })
    expect(editPatch(draft({ secrets: { password: { kind: 'clear' } } }))).toEqual({
      password: SECRET_CLEAR,
    })
    expect(editPatch(draft({ secrets: { password: { kind: 'keep' } } }))).toEqual({})
    // An empty replacement would be read by the hub as "keep": it is not sent as a change.
    expect(editPatch(draft({ secrets: { password: { kind: 'set', value: '' } } }))).toEqual({})
  })
  it('a create sends every shown field that holds something, the default included', () => {
    const created = draft({
      stored: {},
      text: { ...initialText(FORM, {}), host: 'cam.local' },
      secrets: { password: { kind: 'set', value: 'pw' } },
    })
    expect(createValues(created)).toEqual({
      host: 'cam.local',
      port: 443,
      password: 'pw',
      secure: true,
      transport: 'tcp',
    })
  })
  it('a hidden field is never sent', () => {
    const text = { ...initialText(FORM, STORED), proxy: 'http://p' }
    expect(editPatch(draft({ text }))).toEqual({})
    expect(createValues(draft({ stored: {}, text }))).not.toHaveProperty('proxy')
  })
})
