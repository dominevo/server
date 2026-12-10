import { describe, expect, it } from 'vitest'
import {
  assessLaunch,
  confirmProbation,
  MAX_BLACKLIST,
  noteCleanShutdown,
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

  it('does not promote while another bundle is on probation', () => {
    const onProbation = promotePending(withPending(EMPTY_OTA_STATE, '0.1.71'))
    const second = withPending(onProbation, '0.1.72')
    expect(promotePending(second)).toBe(second)
  })

  it('keeps only the newest blacklisted versions', () => {
    let s = EMPTY_OTA_STATE
    for (let i = 1; i <= MAX_BLACKLIST + 5; i += 1) {
      s = rollBack(promotePending(withPending(s, `0.2.${i}`)))
    }
    expect(s.blacklist).toHaveLength(MAX_BLACKLIST)
    expect(s.blacklist.at(-1)).toBe(`0.2.${MAX_BLACKLIST + 5}`)
    const big = parseOtaState({ blacklist: Array.from({ length: 50 }, (_, i) => `1.${i}`) })
    expect(big.blacklist).toHaveLength(MAX_BLACKLIST)
  })

  it('counts an unproven launch, not a clean quit, and gives up at the second', () => {
    const applied = promotePending(withPending(EMPTY_OTA_STATE, '0.1.71'))
    expect(assessLaunch(EMPTY_OTA_STATE).kind).toBe('none')
    const clean = assessLaunch(noteCleanShutdown(applied))
    expect(clean).toMatchObject({
      kind: 'clean-quit',
      state: { probationLaunches: 0, cleanShutdown: false },
    })
    const first = assessLaunch(applied)
    expect(first).toMatchObject({ kind: 'unproven', state: { probationLaunches: 1 } })
    if (first.kind === 'unproven') expect(assessLaunch(first.state).kind).toBe('give-up')
  })
})
