/** What an addon sends as the settings of its widget is read before a form is drawn from it. */
import { describe, expect, it } from 'vitest'
import { readAddonSettings } from '../addon-settings'

const text = { type: 'text', key: 'city', label: 'City' }
const schemaOf = (...fields: readonly unknown[]) => ({
  sections: [{ id: 'main', title: 'Main', fields }],
})

const status = (raw: unknown): string => readAddonSettings(raw).status
const reason = (raw: unknown): string => {
  const read = readAddonSettings(raw)
  return read.status === 'unreadable' ? read.reason : read.status
}

describe('the settings of an addon widget', () => {
  it('are none when it declares none, or no field', () => {
    expect(status(undefined)).toBe('none')
    expect(status(schemaOf())).toBe('none')
  })

  it('are the schema it sent when every field can be drawn', () => {
    const schema = schemaOf(
      text,
      { type: 'select', key: 'look', label: 'Look', options: [{ value: 'a', label: 'A' }] },
      { type: 'separator', key: 'line' },
      { type: 'group', key: 'more', label: 'More', fields: [text] },
    )
    expect(readAddonSettings(schema)).toEqual({ status: 'ok', schema })
  })

  it.each([
    ['a text', 'broken'],
    ['null', null],
    ['no sections', {}],
    ['a section without fields', { sections: [{ id: 'main', title: 'Main' }] }],
    ['a field that is not one', schemaOf(null)],
    ['a field without a key', schemaOf({ type: 'text', label: 'City' })],
    ['a field without a label', schemaOf({ type: 'text', key: 'city' })],
    ['a list without options', schemaOf({ type: 'select', key: 'look', label: 'Look' })],
    ['a group of nothing', schemaOf({ type: 'group', key: 'more', label: 'More' })],
  ])('are unreadable when they are %s', (_what, raw) => {
    expect(status(raw)).toBe('unreadable')
  })

  it('name the kind of field a dashboard does not draw, at any depth', () => {
    const magic = { type: 'magic', key: 'x', label: 'X' }
    expect(
      reason(schemaOf({ type: 'group', key: 'more', label: 'More', fields: [magic] })),
    ).toContain('"magic"')
  })

  it('never ask for a secret: a dashboard is stored in clear and can be shared', () => {
    expect(reason(schemaOf({ type: 'password', key: 'token', label: 'Token' }))).toContain(
      '"password"',
    )
  })

  it('that contain themselves are unreadable, not endless', () => {
    const loop: { type: string; key: string; label: string; fields: unknown[] } = {
      type: 'group',
      key: 'loop',
      label: 'Loop',
      fields: [],
    }
    loop.fields.push(loop)
    expect(status(schemaOf(loop))).toBe('unreadable')
  })
})
