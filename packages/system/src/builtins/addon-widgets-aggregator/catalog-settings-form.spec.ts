import type { ConfigUISchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { catalogSettingsForm } from './catalog-settings-form.js'

const PRIVATE = 'PRIVATE-WORD'
const formOf = (...fields: readonly unknown[]) => ({
  sections: [{ id: 'look', title: 'Look', fields }],
})
const fieldsOf = (...fields: readonly unknown[]) =>
  catalogSettingsForm(formOf(...fields))?.sections[0]?.fields

describe('the settings form of a widget, as anybody signed in reads it', () => {
  it('is the form the addon declared', () => {
    const declared: ConfigUISchema = {
      tabs: [{ id: 'general', label: 'General', icon: 'settings', order: 1 }],
      sections: [
        {
          id: 'look',
          title: 'Look',
          titleKey: 'demo:look',
          tab: 'general',
          columns: 2,
          fields: [
            { type: 'text', key: 'title', label: 'Title', labelKey: 'demo:title', maxLength: 40 },
            { type: 'slider', key: 'size', label: 'Size', min: 1, max: 9, default: 3, unit: 'px' },
            {
              type: 'select',
              key: 'style',
              label: 'Style',
              default: 'round',
              options: [{ value: 'round', label: 'Round', labelKey: 'demo:round' }],
              showWhen: { field: 'title', notEquals: '' },
            },
            { type: 'separator', key: 'line' },
            { type: 'info', key: 'help', label: 'Help', content: 'How it works', variant: 'info' },
            {
              type: 'group',
              key: 'more',
              label: 'More',
              style: 'accordion',
              fields: [{ type: 'boolean', key: 'seconds', label: 'Seconds', default: true }],
            },
            {
              type: 'sub-tabs',
              key: 'days',
              label: 'Days',
              tabs: [
                {
                  id: 'one',
                  label: 'One',
                  fields: [{ type: 'duration', key: 'every', label: 'Every', storageUnit: 's' }],
                },
              ],
            },
          ],
        },
      ],
    }
    expect(catalogSettingsForm(declared)).toEqual(declared)
  })

  it('holds no stored value, however deep', () => {
    const text = { type: 'text', key: 'a', label: 'A', value: PRIVATE }
    const form = catalogSettingsForm({
      values: { a: PRIVATE },
      sections: [
        {
          id: 's',
          title: 'S',
          values: { a: PRIVATE },
          fields: [
            text,
            { type: 'group', key: 'g', label: 'G', value: PRIVATE, fields: [text] },
            {
              type: 'sub-tabs',
              key: 't',
              label: 'T',
              tabs: [{ id: 'x', label: 'X', value: PRIVATE, fields: [text] }],
            },
          ],
        },
      ],
    })
    expect(form?.sections[0]?.fields).toHaveLength(3)
    expect(JSON.stringify(form)).toContain('"key":"a"')
    expect(JSON.stringify(form)).not.toContain(PRIVATE)
  })

  it('holds no list that stored settings fill', () => {
    const options = [{ value: PRIVATE, label: PRIVATE }]
    expect(
      fieldsOf(
        { type: 'select', key: 'a', label: 'A', optionsFrom: 'names', options },
        { type: 'tags', key: 'b', label: 'B', suggestionsFrom: 'names', suggestions: [PRIVATE] },
      ),
    ).toEqual([
      { type: 'select', key: 'a', label: 'A', optionsFrom: 'names', options: [] },
      { type: 'tags', key: 'b', label: 'B', suggestionsFrom: 'names', suggestions: [] },
    ])
  })

  it('says of a secret field, and of one a dashboard does not draw, only what names it', () => {
    const named = { key: 'a', label: 'A' }
    const rest = { default: PRIVATE, placeholder: PRIVATE, value: PRIVATE }
    expect(fieldsOf({ type: 'text', ...named, ...rest, secret: true })).toEqual([
      { type: 'text', ...named, secret: true },
    ])
    for (const extra of [
      { type: 'password' },
      { type: 'object-array', columns: [], value: [{ who: PRIVATE }] },
      { type: 'qr-code', caption: PRIVATE },
      { type: 'widget', widgetConfig: { who: PRIVATE } },
      { type: 'addon-action-button', paramsStatic: { who: PRIVATE } },
      { type: 'editable-array', itemFields: [], defaultItem: { who: PRIVATE } },
      { type: 'a-type-of-tomorrow', who: PRIVATE },
    ]) {
      expect(fieldsOf({ ...rest, ...extra, ...named }), extra.type).toEqual([
        { type: extra.type, ...named },
      ])
    }
  })

  it('keeps of an option its value, its label and its description', () => {
    const option = { value: 'a', label: 'A', labelKey: 'demo:a', description: 'The first' }
    const select = { type: 'select', key: 'a', label: 'A' }
    expect(
      fieldsOf({
        ...select,
        options: [
          { ...option, address: PRIVATE },
          { value: 'b', label: 'B', description: { who: PRIVATE } },
        ],
      }),
    ).toEqual([{ ...select, options: [option, { value: 'b', label: 'B' }] }])
  })

  it('keeps a default that is a plain value or a list of them', () => {
    const field = { type: 'tags', key: 'a', label: 'A' }
    for (const plain of ['x', 0, false, null, [], ['x', 1]]) {
      expect(fieldsOf({ ...field, default: plain })).toEqual([{ ...field, default: plain }])
    }
    for (const other of [{ who: PRIVATE }, [{ who: PRIVATE }], [[PRIVATE]]]) {
      expect(fieldsOf({ ...field, default: other })).toEqual([field])
      expect(fieldsOf({ ...field, defaultByCountry: { IT: 1, FR: other } })).toEqual([
        { ...field, defaultByCountry: { IT: 1 } },
      ])
    }
  })

  it('leaves out a key no field type declares', () => {
    const field = { type: 'text', key: 'a', label: 'A' }
    expect(fieldsOf({ ...field, current: PRIVATE })).toEqual([field])
  })

  it('ends on a form that contains itself', () => {
    const group: Record<string, unknown> = { type: 'group', key: 'g', label: 'G' }
    group['fields'] = [group]
    expect(() => JSON.stringify(catalogSettingsForm(formOf(group)))).not.toThrow()
  })

  it.each([undefined, null, 'broken', [], {}, { sections: 'x' }])('is none for %j', (raw) => {
    expect(catalogSettingsForm(raw)).toBeUndefined()
  })
})
