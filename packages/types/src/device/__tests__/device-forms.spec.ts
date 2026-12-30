/**
 * The forms a device can take (planning#1459): the vocabulary and the one
 * resolution of an operator's choice against what the provider lists.
 */
import { describe, expect, it } from 'vitest'
import {
  DeviceFormsDeclarationSchema,
  DeviceFormsSchema,
  foldForChoice,
  withContainerForm,
  type DeviceForm,
} from '../device-forms.js'
import { CONTAINER_FORM_KEY } from '../container-primary-child.js'
import { DeviceType } from '../device-type.js'

const COVER: DeviceForm = { key: 'cover-1', type: DeviceType.Cover, label: 'Shutter' }
const SWITCH: DeviceForm = { key: 'switch-1', type: DeviceType.Switch, label: 'Relay' }
const FORMS = [COVER, SWITCH] as const

describe('foldForChoice', () => {
  it('no choice is the automatic rule, whatever the provider lists', () => {
    expect(foldForChoice(FORMS, undefined)).toEqual({ kind: 'automatic' })
    expect(foldForChoice(FORMS, null)).toEqual({ kind: 'automatic' })
  })

  it('the container choice folds nothing', () => {
    expect(foldForChoice(FORMS, CONTAINER_FORM_KEY)).toEqual({ kind: 'container' })
  })

  it('a listed key folds exactly that key into the type the provider named', () => {
    expect(foldForChoice(FORMS, 'switch-1')).toEqual({
      kind: 'fold',
      fold: { type: DeviceType.Switch, primaryChildKey: 'switch-1' },
    })
  })

  it('a key the provider no longer lists is unlisted, never another key', () => {
    expect(foldForChoice(FORMS, 'gone')).toEqual({ kind: 'unlisted', key: 'gone' })
    expect(foldForChoice([], 'switch-1')).toEqual({ kind: 'unlisted', key: 'switch-1' })
  })
})

describe('withContainerForm', () => {
  it('appends the container form once, and a provider cannot list that key itself', () => {
    const all = withContainerForm(FORMS)
    expect(all.map((f) => f.key)).toEqual(['cover-1', 'switch-1', CONTAINER_FORM_KEY])
    expect(all.at(-1)?.type).toBe(DeviceType.Container)
    const clash: DeviceForm = { key: CONTAINER_FORM_KEY, type: DeviceType.Light, label: 'x' }
    expect(withContainerForm([clash, COVER]).map((f) => f.type)).toEqual([
      DeviceType.Cover,
      DeviceType.Container,
    ])
  })
})

describe('schemas', () => {
  it('a declaration names its forms and the automatic key', () => {
    expect(
      DeviceFormsDeclarationSchema.safeParse({ forms: FORMS, automatic: 'cover-1' }).success,
    ).toBe(true)
    expect(DeviceFormsDeclarationSchema.safeParse({ forms: FORMS }).success).toBe(false)
  })

  it('the answer carries the choice and why it cannot change', () => {
    const answer = {
      forms: withContainerForm(FORMS),
      automatic: 'cover-1',
      current: 'cover-1',
      choice: null,
      changeable: false,
      reasons: [{ code: 'under-way' }],
      waiting: [],
      left: [],
    }
    expect(DeviceFormsSchema.safeParse(answer).success).toBe(true)
    // A wait that holds nothing up is said apart from what does.
    const waiting = [{ code: 'owner-failed', owner: 'relay-bridge', detail: 'starting' }]
    const waits = { ...answer, changeable: true, reasons: [], waiting }
    expect(DeviceFormsSchema.parse(waits)).toMatchObject({ waiting })
  })
})
