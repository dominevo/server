import { describe, expect, it } from 'vitest'
import { hydrateSchema, type ConfigUISchema } from '../../interfaces/config-ui.js'
import {
  appSectionsOf,
  personFieldsOf,
  personPatchFindings,
  sectionsWithPersonValues,
  servedFormOf,
  standingPersonValues,
} from '../person-settings.js'

/** The pure half of a person's own settings (D1350): one reading of a field for a write and a read. */

const SCHEMA: ConfigUISchema = {
  sections: [
    {
      id: 'playback',
      title: 'Playback',
      app: 'media',
      fields: [
        { type: 'boolean', key: 'autoplay', label: 'Autoplay', default: true },
        { type: 'number', key: 'after', label: 'After', min: 1, max: 20, default: 3 },
        {
          type: 'select',
          key: 'skip',
          label: 'Skip',
          default: 'button',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'button', label: 'Button' },
          ],
        },
        {
          type: 'group',
          key: 'look',
          label: 'Look',
          fields: [
            { type: 'slider', key: 'size', label: 'Size', min: 50, max: 175, default: 100 },
            { type: 'color', key: 'colour', label: 'Colour', default: '#FFFFFF' },
          ],
        },
      ],
    },
    {
      id: 'elsewhere',
      title: 'Elsewhere',
      fields: [{ type: 'text', key: 'note', label: 'Note', maxLength: 4 }],
    },
  ],
}

function served() {
  const form = servedFormOf(hydrateSchema(SCHEMA, {}))
  if (form === null) throw new Error('not a form')
  return form
}

describe('person settings — what a field accepts', () => {
  it('accepts a value of the type, inside the bounds and among the options', () => {
    const fields = personFieldsOf(served().sections)
    expect([...fields.keys()]).toEqual(['autoplay', 'after', 'skip', 'size', 'colour', 'note'])
    expect(
      personPatchFindings(fields, {
        autoplay: false,
        after: 20,
        skip: 'off',
        size: 50,
        colour: '#00FF7F',
        note: 'abcd',
      }),
    ).toEqual([])
  })

  it('names each refused key with its reason, never a value', () => {
    const fields = personFieldsOf(served().sections)
    expect(
      personPatchFindings(fields, {
        autoplay: 'yes',
        after: 21,
        skip: 'auto',
        size: 49,
        colour: 'red',
        note: 'abcde',
        stranger: 1,
      }),
    ).toEqual([
      { key: 'autoplay', reason: 'invalid-value' },
      { key: 'after', reason: 'invalid-value' },
      { key: 'skip', reason: 'invalid-value' },
      { key: 'size', reason: 'invalid-value' },
      { key: 'colour', reason: 'invalid-value' },
      { key: 'note', reason: 'invalid-value' },
      { key: 'stranger', reason: 'unknown-key' },
    ])
  })

  it('refuses a field type a person schema cannot hold', () => {
    const form = servedFormOf(
      hydrateSchema(
        { sections: [{ id: 's', title: 's', fields: [{ type: 'tags', key: 't', label: 't' }] }] },
        {},
      ),
    )
    const fields = personFieldsOf(form?.sections ?? [])
    expect(personPatchFindings(fields, { t: ['a'] })).toEqual([
      { key: 't', reason: 'unsupported-field' },
    ])
  })
})

describe('person settings — what is read back', () => {
  it('a stored key the schema dropped, and a value its field no longer accepts, read as the default', () => {
    const form = served()
    const standing = standingPersonValues(personFieldsOf(form.sections), {
      autoplay: false,
      skip: 'auto',
      gone: 1,
    })
    expect(standing).toEqual({ autoplay: false })
    const [playback] = sectionsWithPersonValues(appSectionsOf(form, 'media'), standing)
    const values = new Map(
      [...personFieldsOf(playback === undefined ? [] : [playback])].map(([key, field]) => [
        key,
        field['value'],
      ]),
    )
    expect(Object.fromEntries(values)).toEqual({
      autoplay: false,
      after: 3,
      skip: 'button',
      size: 100,
      colour: '#FFFFFF',
    })
  })

  it('keeps only the sections that name the app, in the order they are declared', () => {
    expect(appSectionsOf(served(), 'media').map((section) => section['id'])).toEqual(['playback'])
    expect(appSectionsOf(served(), 'other')).toEqual([])
  })
})
