import { describe, expect, it } from 'vitest'
import { FIELD_KIND_TRAITS } from '../../headless/settings-form/field-kinds'
import { WEB_FIELD_WIDGETS } from '../config-form-field'

describe('WEB_FIELD_WIDGETS', () => {
  it('names a widget for every field kind the engine classifies', () => {
    const kinds = Object.keys(FIELD_KIND_TRAITS).sort()
    expect(Object.keys(WEB_FIELD_WIDGETS).sort()).toEqual(kinds)
  })

  it('has a callable widget for every editable or action kind', () => {
    for (const [kind, traits] of Object.entries(FIELD_KIND_TRAITS)) {
      if (traits.editable || traits.action) {
        expect(typeof WEB_FIELD_WIDGETS[kind as keyof typeof WEB_FIELD_WIDGETS], kind).toBe(
          'function',
        )
      }
    }
  })
})
