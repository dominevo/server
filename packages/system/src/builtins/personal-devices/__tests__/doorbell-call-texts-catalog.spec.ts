import { describe, expect, it } from 'vitest'
import { doorbellCallTexts } from '../call/doorbell-call-texts.js'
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
