import { describe, expect, it } from 'vitest'
import { translatorFor } from '../i18n/index.js'
import {
  EMPTY_TEST_DRAFT,
  PHONE_MEDIA_LABEL_KEYS,
  PHONE_TEST_MEDIA,
  phoneStateView,
  testPushInputOf,
  testPushReady,
  toggleMedia,
} from '../phone-model.js'
import { NC_SETTINGS_PAGES } from '../nc-model.js'

const STATES = ['unknown', 'unsupported', 'not-asked', 'denied', 'registering', 'registered', 'error'] as const

describe('This phone', () => {
  it('offers Enable only where the permission flow can help', () => {
    const enable = STATES.filter((s) => phoneStateView(s).canEnable)
    expect(enable).toEqual(['not-asked', 'denied', 'error'])
  })
  it('shows a not-yet-read state as pending, never as "not asked"', () => {
    expect(phoneStateView('unknown')).toMatchObject({ tone: 'neutral', canEnable: false })
    expect(phoneStateView('unknown').labelKey).not.toBe(phoneStateView('not-asked').labelKey)
  })
  it('has a label in both languages for every state, medium and settings page', () => {
    for (const lang of ['en', 'it']) {
      const t = translatorFor(lang)
      for (const s of STATES) expect(t(phoneStateView(s).labelKey)).not.toBe(phoneStateView(s).labelKey)
      for (const m of PHONE_TEST_MEDIA) expect(t(PHONE_MEDIA_LABEL_KEYS[m])).not.toBe(PHONE_MEDIA_LABEL_KEYS[m])
      for (const p of NC_SETTINGS_PAGES) expect(t(p.labelKey)).not.toBe(p.labelKey)
    }
  })
  it('keeps the chip order whichever is picked first', () => {
    expect(toggleMedia(toggleMedia([], 'live'), 'image')).toEqual(['image', 'live'])
    expect(toggleMedia(['image', 'live'], 'image')).toEqual(['live'])
  })
  it('needs a camera only when a medium is attached', () => {
    expect(testPushReady(EMPTY_TEST_DRAFT)).toBe(true)
    expect(testPushReady({ media: ['gif'], cameraId: null })).toBe(false)
    expect(testPushReady({ media: ['gif'], cameraId: 4 })).toBe(true)
  })
  it('sends the plain test with no camera and media with one', () => {
    expect(testPushInputOf({ media: [], cameraId: 4 })).toEqual({ media: [], cameraId: null })
    expect(testPushInputOf({ media: ['video'], cameraId: 4 })).toEqual({ media: ['video'], cameraId: 4 })
  })
})

describe('test notification media hint', () => {
  it('says what is sent when nothing is attached, and stays silent once a medium is picked', async () => {
    const { mediaHintKey } = await import('../phone-model.js')
    expect(mediaHintKey([])).toBe('app.phone.mediaNoneHint')
    expect(mediaHintKey(['image'])).toBeNull()
    for (const lang of ['en', 'it']) {
      expect(translatorFor(lang)('app.phone.mediaNoneHint')).not.toBe('app.phone.mediaNoneHint')
    }
  })
})
