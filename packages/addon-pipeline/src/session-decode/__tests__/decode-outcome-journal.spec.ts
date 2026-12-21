import { describe, expect, it } from 'vitest'
import { DECODE_JOURNAL_CAPACITY, DecodeOutcomeJournal } from '../decode-outcome-journal.js'

describe('DecodeOutcomeJournal', () => {
  it('numbers entries monotonically and keeps them until read past', () => {
    const journal = new DecodeOutcomeJournal()
    journal.record(1, 'no-first-frame', 'videotoolbox')
    journal.record(2, 'first-frame', null)
    expect(journal.snapshot()).toEqual({
      headSeq: 2,
      recent: [
        { seq: 1, deviceId: 1, outcome: 'no-first-frame', backend: 'videotoolbox' },
        { seq: 2, deviceId: 2, outcome: 'first-frame', backend: null },
      ],
    })
    // Reading is not consuming: a missed poll loses nothing.
    expect(journal.snapshot().recent).toHaveLength(2)
  })

  it('is bounded and keeps the newest entries', () => {
    const journal = new DecodeOutcomeJournal()
    for (let i = 0; i < DECODE_JOURNAL_CAPACITY + 5; i++) journal.record(i, 'first-frame', null)
    const { headSeq, recent } = journal.snapshot()
    expect(recent).toHaveLength(DECODE_JOURNAL_CAPACITY)
    expect(headSeq).toBe(DECODE_JOURNAL_CAPACITY + 5)
    expect(recent.at(-1)?.seq).toBe(headSeq)
  })
})
