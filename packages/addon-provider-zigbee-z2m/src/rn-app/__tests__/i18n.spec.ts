import { describe, expect, it } from 'vitest'
import { EN, IT, translatorFor } from '../i18n/index.js'
import { joinStageKey, roleKey } from '../mesh-model.js'

describe('the Zigbee app catalogs', () => {
  it('Italian carries exactly the English keys', () => {
    expect(Object.keys(IT.strings).sort()).toEqual(Object.keys(EN.strings).sort())
  })
  it('every role, join stage and node state the model names resolves', () => {
    const t = translatorFor('en')
    for (const role of [
      'coordinator',
      'router',
      'border-router',
      'end-device',
      'sleepy-end-device',
      'unknown',
    ] as const) {
      expect(t(roleKey(role))).not.toBe(roleKey(role))
    }
    for (const stage of ['announced', 'interviewing', 'ready', 'failed', 'left'] as const) {
      expect(t(joinStageKey(stage))).not.toBe(joinStageKey(stage))
    }
    for (const state of ['online', 'offline', 'unknown'])
      expect(t(`z2m.state.${state}`)).not.toBe(`z2m.state.${state}`)
  })
  it('fills slots and reads Italian where translated', () => {
    expect(translatorFor('it')('z2m.join.countdown', { seconds: 5 })).toBe('Si chiude tra 5 s')
    expect(translatorFor('de')('z2m.title')).toBe(translatorFor('en')('z2m.title'))
  })
})
