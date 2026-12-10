import { describe, expect, it } from 'vitest'
import {
  confirmProbation,
  EMPTY_OTA_STATE,
  parseOtaState,
  promotePending,
  rollBack,
  versionsToKeep,
  withPending,
} from '../role/viewer-ota-state'

describe('viewer OTA state', () => {
  it('promotes the pending version to active on probation and remembers the one it replaced', () => {
    const s = promotePending(withPending({ ...EMPTY_OTA_STATE, active: '0.1.70' }, '0.1.71'))
    expect(s).toMatchObject({
      active: '0.1.71',
      previous: '0.1.70',
      pending: null,
      probation: '0.1.71',
    })
  })

  it('promotes nothing when nothing is pending', () => {
    expect(promotePending(EMPTY_OTA_STATE)).toBe(EMPTY_OTA_STATE)
  })

  it('confirms a probation version', () => {
    const s = confirmProbation(promotePending(withPending(EMPTY_OTA_STATE, '0.1.71')))
    expect(s).toMatchObject({ active: '0.1.71', probation: null })
  })

  it('rolls back to the previous version and blacklists the bad one', () => {
    const s = rollBack(
      promotePending(withPending({ ...EMPTY_OTA_STATE, active: '0.1.70' }, '0.1.71')),
    )
    expect(s).toMatchObject({ active: '0.1.70', probation: null, blacklist: ['0.1.71'] })
  })

  it('rolls back to the packed copy when there was no previous OTA', () => {
    const s = rollBack(promotePending(withPending(EMPTY_OTA_STATE, '0.1.71')))
    expect(s.active).toBeNull()
  })

  it('does not roll back a proven version', () => {
    const proven = confirmProbation(promotePending(withPending(EMPTY_OTA_STATE, '0.1.71')))
    expect(rollBack(proven)).toBe(proven)
  })

  it('keeps active, previous and pending directories only', () => {
    const keep = versionsToKeep({ ...EMPTY_OTA_STATE, active: '3', previous: '2', pending: '4' })
    expect([...keep].sort()).toEqual(['2', '3', '4'])
  })

  it('survives a corrupt state file', () => {
    expect(parseOtaState('nope')).toEqual(EMPTY_OTA_STATE)
    expect(parseOtaState({ active: 5, blacklist: ['x', '1.2'] })).toMatchObject({
      active: null,
      blacklist: ['1.2'],
    })
  })
})
