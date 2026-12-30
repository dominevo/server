import type { DeviceForms, SetDeviceFormResult } from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  canGiveBack,
  changeView,
  isUnsettled,
  pickNotInForce,
  previewOf,
  readRefusal,
  staysByRisk,
} from '../device-form-model'

const FORMS: DeviceForms = {
  forms: [
    { key: 'relay-1', type: DeviceType.Light, label: 'Path lights' },
    { key: 'container', type: DeviceType.Container, label: 'Container' },
  ],
  automatic: 'container',
  current: 'relay-1',
  choice: 'relay-1',
  changeable: true,
  reason: null,
  waiting: null,
  left: [],
}

const ANSWER: SetDeviceFormResult = {
  status: 'dry-run',
  choice: 'container',
  refusals: [],
  report: null,
  back: null,
  stamp: 's1',
}

const BACK: NonNullable<SetDeviceFormResult['back']> = {
  from: 'relay-1',
  creates: { key: 'relay-1', type: DeviceType.Light, label: 'Path lights', stableId: 'b:1' },
  moves: [],
  stays: [],
  unread: [],
  recorded: true,
  lost: [],
  externalIdentityChange: [],
  childDeviceId: null,
}

const stay = (refId: string, risk: 'may-stop' | null): DeviceForms['left'][number] => ({
  kind: 'automation',
  owner: 'automation-engine',
  refId,
  label: refId,
  reason: 'own',
  risk,
  warning: null,
  detail: null,
})

describe('the words of a refusal', () => {
  it('a known name is taken off, with the addon it is about', () => {
    expect(
      readRefusal('owner-failed:voice-export could not say what names this device: timed out'),
    ).toEqual({
      code: 'owner-failed',
      owner: 'voice-export',
      detail: 'could not say what names this device: timed out',
    })
    expect(readRefusal('owner-not-ready:voice-export: it is installed')).toEqual({
      code: 'owner-not-ready',
      owner: 'voice-export',
      detail: 'it is installed',
    })
    expect(readRefusal('settings-held: Setting delay was made')).toMatchObject({
      code: 'settings-held',
      owner: null,
      detail: 'Setting delay was made',
    })
  })

  it('unknown words are kept whole', () => {
    const text = 'its integration is not running, so the child cannot be created: stopped'
    expect(readRefusal(text)).toEqual({ code: null, owner: null, detail: text })
  })
})

describe('an answer read as a preview', () => {
  const CHANGED = 'state-changed: the device changed since the preview, look at it again'

  it('a refused old stamp with the plan of now is a new preview that can be confirmed', () => {
    const preview = previewOf({ ...ANSWER, status: 'refused', refusals: [CHANGED], stamp: 's2' })
    expect(preview).toMatchObject({ replaced: true, refusals: [] })
  })

  it('without a plan it stays a refusal', () => {
    const preview = previewOf({ ...ANSWER, status: 'refused', refusals: [CHANGED], stamp: null })
    expect(preview.replaced).toBe(false)
    expect(preview.refusals.map((r) => r.code)).toEqual(['state-changed'])
  })

  it('another reason next to it still holds the change up', () => {
    const preview = previewOf({
      ...ANSWER,
      status: 'refused',
      refusals: [CHANGED, 'the device is offline'],
      stamp: 's2',
    })
    expect(preview.refusals.map((r) => r.detail)).toEqual(['the device is offline'])
  })
})

describe('what a change does', () => {
  it('an owner that could not be read is named, from the way back and from the next fold', () => {
    const view = changeView({
      ...ANSWER,
      back: { ...BACK, unread: ['weather-panel could not say what names this device'] },
      report: {
        deviceId: 1,
        status: 'dry-run',
        childDeviceId: 2,
        declaredType: 'switch',
        typeMatches: null,
        refusals: [],
        repoint: {
          from: 2,
          to: 1,
          dryRun: true,
          providers: [
            { addonId: 'automation-engine', read: 'ok', error: null },
            { addonId: 'old-panel', read: 'not-implemented', error: null },
          ],
          references: [],
          settingsLost: [],
          externalIdentityChange: [],
        },
      },
    })
    expect(view.unread).toEqual(['weather-panel', 'old-panel'])
    expect(view.absorbs).toBe(true)
  })

  it('a fold without a full record is said', () => {
    expect(changeView({ ...ANSWER, back: { ...BACK, recorded: false } }).noRecord).toBe(true)
    expect(changeView({ ...ANSWER, back: BACK }).noRecord).toBe(false)
  })

  it('what may stop working comes first', () => {
    const order = staysByRisk([stay('calm', null), stay('risky', 'may-stop')])
    expect(order.map((s) => s.refId)).toEqual(['risky', 'calm'])
  })
})

describe('the state of the forms', () => {
  it('is settled when nothing waits', () => {
    expect(isUnsettled(FORMS)).toBe(false)
    expect(isUnsettled(null)).toBe(false)
    expect(isUnsettled(undefined)).toBe(false)
  })

  it('is unsettled while a change is under way, gives back, or a pick is not in force', () => {
    expect(isUnsettled({ ...FORMS, changeable: false })).toBe(true)
    expect(isUnsettled({ ...FORMS, waiting: 'x' })).toBe(true)
    expect(isUnsettled({ ...FORMS, choice: 'container' })).toBe(true)
  })

  it('no pick of the operator is not a pick that waits', () => {
    expect(pickNotInForce({ ...FORMS, choice: null })).toBeNull()
  })

  it('giving back is offered on a container unless another form is the pick', () => {
    const left = [stay('a', null)]
    const container = { ...FORMS, current: 'container', left }
    expect(canGiveBack({ ...container, choice: 'container' })).toBe(true)
    expect(canGiveBack({ ...container, choice: null })).toBe(true)
    expect(canGiveBack({ ...container, choice: 'relay-1' })).toBe(false)
    expect(canGiveBack({ ...FORMS, choice: null, left })).toBe(true)
    expect(canGiveBack(FORMS)).toBe(false)
    expect(canGiveBack({ ...FORMS, left, changeable: false })).toBe(false)
  })
})
