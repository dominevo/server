import { describe, expect, it, vi } from 'vitest'
import {
  doorbellCallTexts,
  neutralBodyPort,
  readNeutralAlertBody,
} from '../call/doorbell-call-texts.js'
import { NEUTRAL_ALERT_BODY } from '../push/push-payload.js'
import { serverCatalogLookup } from '../call/server-catalog-lookup.js'

describe('the doorbell texts read the catalog this package ships', () => {
  it('serves the Italian text, not the English beside the key', () => {
    const texts = doorbellCallTexts(serverCatalogLookup('it'))
    expect(texts.title).not.toBe('Doorbell')
    expect(texts.pressBody).not.toBe('Someone is at the door')
    expect(texts.missedBody).not.toBe('Missed call from the doorbell')
  })

  it('English answers nothing, the phrase carries it', () => {
    expect(doorbellCallTexts(serverCatalogLookup('en')).title).toBe('Doorbell')
  })
})

describe('the neutral banner body reads the catalog this package ships', () => {
  const sources = (language: 'it' | 'en' | null) => ({
    defaultLanguage: async () => language,
    lookup: serverCatalogLookup,
  })

  it('serves Italian, and English when the language is unknown', async () => {
    const it = await readNeutralAlertBody(sources('it'))
    expect(it).not.toBe(NEUTRAL_ALERT_BODY)
    expect(it.length).toBeGreaterThan(0)
    expect(await readNeutralAlertBody(sources(null))).toBe(NEUTRAL_ALERT_BODY)
  })
})

describe('the neutral body port the addon hands the push service', () => {
  const api = (defaultLanguage: 'it' | 'en' | null) => {
    const query = vi.fn(async () => ({ defaultLanguage }))
    return { query, api: { system: { info: { query } } } }
  }

  it('reads the language from system.info through ctx.api, and serves that language catalog', async () => {
    const italian = api('it')
    const text = await neutralBodyPort(italian.api, serverCatalogLookup)()
    expect(italian.query).toHaveBeenCalledTimes(1)
    expect(text).toBe(
      await readNeutralAlertBody({
        defaultLanguage: async () => 'it',
        lookup: serverCatalogLookup,
      }),
    )
    expect(text).not.toBe(NEUTRAL_ALERT_BODY)
  })

  it('answers English when the hub has no language, and refuses on a failed read (the caller falls back)', async () => {
    expect(await neutralBodyPort(api(null).api, serverCatalogLookup)()).toBe(NEUTRAL_ALERT_BODY)
    const failing = { system: { info: { query: async () => Promise.reject(new Error('down')) } } }
    await expect(neutralBodyPort(failing, serverCatalogLookup)()).rejects.toThrow('down')
  })
})
