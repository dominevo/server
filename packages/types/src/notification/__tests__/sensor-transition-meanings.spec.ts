import { describe, expect, it } from 'vitest'

import { frameworkCatalogLookup } from '../../i18n/framework-catalogs-node'
import { vocabTextFor } from '../../device/cap-vocabulary/vocab-text'
import { NC_SENSOR_LEVEL_KINDS } from '../sensor-level'
import { NC_SENSOR_TRANSITION_KINDS } from '../sensor-raised'
import {
  NC_SENSOR_DWELL_MEANINGS,
  NC_SENSOR_TRANSITION_MEANINGS,
  sensorDwellMeaning,
  sensorTransitionMeaning,
} from '../sensor-transition-meanings'

const italian = vocabTextFor('it', frameworkCatalogLookup('it'))

describe('NC_SENSOR_TRANSITION_MEANINGS', () => {
  it.each(NC_SENSOR_TRANSITION_KINDS)('%s has starts and finishes in en and it', (kind) => {
    const meaning = NC_SENSOR_TRANSITION_MEANINGS[kind]
    expect(meaning).toBeDefined()
    for (const edge of [meaning?.starts, meaning?.finishes]) {
      expect(edge?.en.trim().length).toBeGreaterThan(0)
      expect(edge === undefined ? '' : italian.text(edge).trim().length).toBeGreaterThan(0)
    }
  })

  it('reads the Italian of an edge from the catalog', () => {
    const flood = sensorTransitionMeaning('flood')
    expect(flood && italian.text(flood.finishes)).toBe('di nuovo asciutto')
    const co = sensorTransitionMeaning('carbon-monoxide')
    expect(co && italian.text(co.starts)).toBe('monossido rilevato')
    const cycle = sensorTransitionMeaning('appliance-cycle')
    expect(cycle && italian.text(cycle.finishes)).toBe('il ciclo è terminato')
    const lock = sensorTransitionMeaning('lock')
    expect(lock?.starts.en).toBe('opened')
    expect(lock?.finishes.en).toBe('locked')
    expect(lock && italian.text(lock.finishes)).toBe('viene chiusa a chiave')
  })

  it('has no entry for a kind that has no raise', () => {
    expect(Object.keys(NC_SENSOR_TRANSITION_MEANINGS).sort()).toEqual(
      [...NC_SENSOR_TRANSITION_KINDS].sort(),
    )
    expect(sensorTransitionMeaning('doorbell')).toBeUndefined()
    expect(sensorTransitionMeaning(' Flood ')?.finishes.en).toBe('dry again')
  })
})

describe('NC_SENSOR_DWELL_MEANINGS (planning#1145)', () => {
  it.each(
    NC_SENSOR_LEVEL_KINDS,
  )('%s says what staying raised and staying cleared mean, en and it', (kind) => {
    const meaning = sensorDwellMeaning(kind)
    expect(meaning).toBeDefined()
    for (const phrase of [meaning?.raised, meaning?.cleared]) {
      expect(phrase?.en.trim().length).toBeGreaterThan(0)
      expect(phrase === undefined ? '' : italian.text(phrase).trim().length).toBeGreaterThan(0)
    }
  })

  it('has exactly the level-bearing kinds, and the Italian reads from the catalog', () => {
    expect(Object.keys(NC_SENSOR_DWELL_MEANINGS).sort()).toEqual([...NC_SENSOR_LEVEL_KINDS].sort())
    expect(sensorDwellMeaning('doorbell')).toBeUndefined()
    const contact = sensorDwellMeaning(' Contact ')
    expect(contact && italian.text(contact.raised)).toBe('ancora aperto')
  })
})
