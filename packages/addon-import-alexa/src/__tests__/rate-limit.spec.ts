import { describe, expect, it } from 'vitest'
import { SPEAK_COLLAPSE_MS, SPEAK_MIN_GAP_MS, SPEAK_UNKNOWN_HOLD_MS } from '../speak/constants.js'
import { admitSpeech, emptySpeechLedger, holdSpeech } from '../speak/rate-limit.js'

describe('admitSpeech', () => {
  it('collapses the same text and rate-limits a different one inside the gap', () => {
    const first = admitSpeech(emptySpeechLedger(), 'echo-1', 'Person at the door', 1_000)
    expect(first.decision).toBe('admit')
    const again = admitSpeech(first.ledger, 'echo-1', 'Person at the door', 1_000 + 1_000)
    expect(again.decision).toBe('collapsed')
    expect(again.ledger).toBe(first.ledger)
    const other = admitSpeech(
      first.ledger,
      'echo-1',
      'Vehicle in the drive',
      1_000 + SPEAK_MIN_GAP_MS - 1,
    )
    expect(other.decision).toBe('rate_limited')
    const later = admitSpeech(
      first.ledger,
      'echo-1',
      'Vehicle in the drive',
      1_000 + SPEAK_COLLAPSE_MS,
    )
    expect(later.decision).toBe('admit')
  })

  it('does not let one Echo silence another', () => {
    const first = admitSpeech(emptySpeechLedger(), 'echo-1', 'hello', 0)
    const second = admitSpeech(first.ledger, 'echo-2', 'hello', 0)
    expect(second.decision).toBe('admit')
  })
})

describe('holds (planning#1495)', () => {
  it('a hold lives per Echo and text, and another admitted text does not erase it', () => {
    const first = admitSpeech(emptySpeechLedger(), 'echo-1', 'A', 0)
    const held = holdSpeech(first.ledger, 'echo-1', 'A', 1_000)
    const other = admitSpeech(held, 'echo-1', 'B', SPEAK_MIN_GAP_MS + 1_000)
    expect(other.decision).toBe('admit')
    const retry = admitSpeech(other.ledger, 'echo-1', 'A', SPEAK_MIN_GAP_MS * 3)
    expect(retry.decision).toBe('held')
    expect(retry.remainingMs).toBe(1_000 + SPEAK_UNKNOWN_HOLD_MS - SPEAK_MIN_GAP_MS * 3)
    expect(admitSpeech(other.ledger, 'echo-2', 'A', SPEAK_MIN_GAP_MS * 3).decision).toBe('admit')
  })

  it('an expired hold is pruned and the text is admitted again', () => {
    const held = holdSpeech(emptySpeechLedger(), 'echo-1', 'A', 0)
    const later = admitSpeech(held, 'echo-1', 'A', SPEAK_UNKNOWN_HOLD_MS)
    expect(later.decision).toBe('admit')
    expect(later.ledger.holds).toEqual({})
  })

  it('holding does not mutate the ledger it was given', () => {
    const base = emptySpeechLedger()
    holdSpeech(base, 'echo-1', 'A', 0)
    expect(base.holds).toEqual({})
  })
})
