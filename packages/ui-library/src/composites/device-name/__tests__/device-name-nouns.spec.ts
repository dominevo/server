/** The noun dictionary is `vocab` catalog data (D1112): read through the real loader. */
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { describe, expect, it } from 'vitest'
import {
  DEVICE_ROLE_NOUNS,
  DEVICE_TYPE_NOUNS,
  deviceNameNouns,
  isDeviceNameStock,
  nounSpecFor,
  shortNounText,
} from '../device-name-nouns'

const italian = frameworkCatalogLookup('it')
const english = frameworkCatalogLookup('en')

describe('device noun catalog', () => {
  it('names every noun by identity under vocab:noun', () => {
    for (const spec of [...DEVICE_ROLE_NOUNS, ...DEVICE_TYPE_NOUNS]) {
      expect(spec.label.key).toMatch(/^vocab:noun\.(role|type)\.[A-Za-z]+$/)
      expect(spec.short.key).toBe(`${spec.label.key}.short`)
    }
  })

  it('reads the short noun in Italian and English', () => {
    expect(shortNounText(nounSpecFor(null, 'light'), italian)).toBe('Luce')
    expect(shortNounText(nounSpecFor(null, 'light'), english)).toBe('Light')
    expect(shortNounText(nounSpecFor('pir-sensor', 'sensor'), italian)).toBe('PIR')
  })

  it('matches stock words of either language', () => {
    expect(isDeviceNameStock('Luce', null, 'light', italian)).toBe(true)
    expect(isDeviceNameStock('Light', null, 'light', italian)).toBe(true)
    expect(isDeviceNameStock('Garage door', null, 'light', italian)).toBe(false)
    expect(deviceNameNouns('it', italian).shortNoun(null, 'camera')).toBe('Telecamera')
  })
})
