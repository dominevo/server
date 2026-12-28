/** The words of the recorded fields that are not a trigger (planning#1422). */
import { describe, expect, it } from 'vitest'
import { petFeederCapability } from '../../capabilities/pet-feeder.cap.js'
import { vocabTextFor } from '../../device/cap-vocabulary/vocab-text.js'
import { frameworkCatalogLookup } from '../framework-catalogs-node.js'
import { HISTORY_FIELD_LABELS, historyFieldLabel } from '../history-field-labels.js'

const NAMED = ['foodLevel', 'bowlFood', 'food1', 'food2'] as const

describe('history field labels', () => {
  it.each(
    NAMED,
  )('pet-feeder %s: the English of the table is the recorded display name', (field) => {
    expect(petFeederCapability.history.fields[field].displayName).toBe(
      historyFieldLabel('pet-feeder', field)?.en,
    )
  })

  it('the food level has an Italian word', () => {
    const it_ = vocabTextFor('it', frameworkCatalogLookup('it'))
    const label = historyFieldLabel('pet-feeder', 'foodLevel')
    expect(label === null ? null : it_.text(label)).toBe('Livello del cibo')
  })

  it('names no field the vocabulary already has: such an entry is an automation trigger', () => {
    const triggers = petFeederCapability.vocabulary.state.map((one) => `pet-feeder.${one.field}`)
    expect(Object.keys(HISTORY_FIELD_LABELS).filter((id) => triggers.includes(id))).toEqual([])
    expect(triggers).toEqual([
      'pet-feeder.lowFood',
      'pet-feeder.feeding',
      'pet-feeder.desiccantLeftDays',
    ])
  })

  it('answers null for a field it does not name, an inherited name included', () => {
    expect(historyFieldLabel('pet-feeder', 'eating')).toBeNull()
    expect(historyFieldLabel('toString', '')).toBeNull()
  })
})
