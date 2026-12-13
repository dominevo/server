import type { ConfigField } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  FIELD_KIND_TRAITS,
  resolveField,
  type FieldKind,
  type FieldKindTraits,
  type FieldWidgetRegistry,
} from '../field-kinds'

describe('FIELD_KIND_TRAITS', () => {
  it('classifies the kinds the engine acts on differently', () => {
    expect(FIELD_KIND_TRAITS.text).toMatchObject({
      valueBearing: true,
      editable: true,
    })
    expect(FIELD_KIND_TRAITS.group.container).toBe(true)
    expect(FIELD_KIND_TRAITS.button.alwaysImmediate).toBe(true)
    expect(FIELD_KIND_TRAITS['addon-action-button'].action).toBe(true)
    expect(FIELD_KIND_TRAITS.widget.editable).toBe(false)
  })

  it('refuses, at typecheck, a table that leaves a kind unclassified', () => {
    // @ts-expect-error `number` and every other kind are missing: a new kind in @dominevo/types fails the same way
    const incomplete = { text: FIELD_KIND_TRAITS.text } satisfies Record<FieldKind, FieldKindTraits>
    expect(Object.keys(incomplete)).toEqual(['text'])
  })

  it('refuses, at typecheck, a kind the types package does not have', () => {
    const withExtra = {
      ...FIELD_KIND_TRAITS,
      // @ts-expect-error a kind that is not in ConfigField['type'] is an excess key
      'not-a-kind': FIELD_KIND_TRAITS.text,
    } satisfies Record<FieldKind, FieldKindTraits>
    expect(withExtra['not-a-kind']).toBeDefined()
  })
})

const REGISTRY: FieldWidgetRegistry<string> = {
  text: 'text',
  number: 'number',
  group: 'group',
}

function resolve(field: ConfigField, values: Record<string, unknown> = {}, isAdmin = false) {
  return resolveField(field, { values, registry: REGISTRY, isAdmin })
}

describe('resolveField', () => {
  it('draws a kind the platform has a widget for', () => {
    expect(resolve({ type: 'text', key: 'a', label: 'A' })).toEqual({
      kind: 'widget',
      type: 'text',
      multiple: false,
    })
  })

  it('hides a field whose showWhen is not met', () => {
    const field: ConfigField = {
      type: 'text',
      key: 'a',
      label: 'A',
      showWhen: { field: 'mode', equals: 'on' },
    }
    expect(resolve(field, { mode: 'off' })).toEqual({ kind: 'hidden' })
    expect(resolve(field, { mode: 'on' }).kind).toBe('widget')
  })

  it('degrades a kind with no widget to unsupported, never a crash', () => {
    expect(resolve({ type: 'slider', key: 's', label: 'S', min: 0, max: 1 })).toEqual({
      kind: 'unsupported',
      type: 'slider',
    })
  })

  it('draws readonlyField and a role the viewer lacks as read-only, with the reason', () => {
    expect(resolve({ type: 'text', key: 'a', label: 'A', readonlyField: true })).toMatchObject({
      kind: 'readonly',
      reason: 'readonlyField',
    })
    const adminOnly: ConfigField = {
      type: 'text',
      key: 'a',
      label: 'A',
      minRole: 'admin',
    }
    expect(resolve(adminOnly, {}, false)).toMatchObject({
      kind: 'readonly',
      reason: 'role',
    })
    expect(resolve(adminOnly, {}, true).kind).toBe('widget')
  })

  it('reports a multiple field as multiple, and a group never', () => {
    expect(
      resolve({
        type: 'text',
        key: 'a',
        label: 'A',
        multiple: { min: 1, max: 3 },
      }),
    ).toMatchObject({ kind: 'widget', multiple: true })
    expect(resolve({ type: 'group', key: 'g', label: 'G', fields: [] })).toMatchObject({
      kind: 'widget',
      multiple: false,
    })
  })
})
