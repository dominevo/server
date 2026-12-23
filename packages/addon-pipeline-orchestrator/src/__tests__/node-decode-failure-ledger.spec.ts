import { describe, expect, it } from 'vitest'
import {
  type DecodeJournalPosition,
  foldDecodeJournal,
  NodeDecodeFailureLedger,
} from '../node-decode-failure-ledger.js'
import { NODE_DECODE_BACKOFF_MS, NODE_DECODE_FAILURE_WINDOW_MS } from '../orchestrator-types.js'

const MIN = 60_000

function rig(): { ledger: NodeDecodeFailureLedger; advance: (ms: number) => void } {
  let t = 1_000_000
  return { ledger: new NodeDecodeFailureLedger(() => t), advance: (ms) => (t += ms) }
}

const fail = (l: NodeDecodeFailureLedger, device: number) =>
  l.observe('mac', device, 'no-first-frame')

describe('NodeDecodeFailureLedger', () => {
  it('one camera that never decodes does not exclude the node', () => {
    const { ledger } = rig()
    expect(fail(ledger, 1)).toBeNull()
    expect(fail(ledger, 1)).toBeNull()
    expect(ledger.isExcluded('mac')).toBe(false)
  })

  it('a node never observed is not excluded (a dropped or absent report excludes nothing)', () => {
    const { ledger } = rig()
    expect(ledger.isExcluded('never-seen')).toBe(false)
    expect(ledger.takeReadmitted()).toEqual([])
  })

  it('two distinct cameras exclude it; only the first of the episode notifies', () => {
    const { ledger, advance } = rig()
    fail(ledger, 1)
    const t = fail(ledger, 2)
    expect(t).toEqual({
      kind: 'excluded',
      windowMs: 2 * MIN,
      step: 1,
      deviceIds: [1, 2],
      firstOfEpisode: true,
    })
    expect(ledger.isExcluded('mac')).toBe(true)
    // inside the window a late report changes nothing
    expect(fail(ledger, 3)).toBeNull()
    advance(2 * MIN)
    expect(ledger.isExcluded('mac')).toBe(false)
    // re-admitted: ONE failing camera is the retry and starts the next window
    const next = fail(ledger, 1)
    expect(next).toMatchObject({ kind: 'excluded', step: 2, firstOfEpisode: false })
  })

  it('the backoff runs 2/4/8/16/20/20 minutes', () => {
    const { ledger, advance } = rig()
    fail(ledger, 1)
    const windows: number[] = []
    let t = fail(ledger, 2)
    for (let i = 0; i < 6; i++) {
      if (t?.kind !== 'excluded') throw new Error('expected an exclusion')
      windows.push(t.windowMs / MIN)
      advance(t.windowMs)
      t = fail(ledger, 1)
    }
    expect(windows).toEqual([2, 4, 8, 16, 20, 20])
    expect(NODE_DECODE_BACKOFF_MS.at(-1)).toBe(20 * MIN)
  })

  it('is out of placement inside the window and back after it, announced once', () => {
    const { ledger, advance } = rig()
    fail(ledger, 1)
    fail(ledger, 2)
    advance(2 * MIN - 1)
    expect(ledger.isExcluded('mac')).toBe(true)
    expect(ledger.takeReadmitted()).toEqual([])
    advance(1)
    expect(ledger.isExcluded('mac')).toBe(false)
    expect(ledger.takeReadmitted()).toEqual(['mac'])
    expect(ledger.takeReadmitted()).toEqual([])
  })

  it('a first frame resets the step and reports the recovery', () => {
    const { ledger, advance } = rig()
    fail(ledger, 1)
    fail(ledger, 2)
    advance(2 * MIN)
    fail(ledger, 1) // step 2
    advance(4 * MIN)
    expect(ledger.observe('mac', 1, 'first-frame')).toEqual({ kind: 'recovered' })
    expect(ledger.isExcluded('mac')).toBe(false)
    // a new episode starts from the shortest window and notifies again
    fail(ledger, 1)
    expect(fail(ledger, 2)).toMatchObject({ windowMs: 2 * MIN, step: 1, firstOfEpisode: true })
  })

  it('a first frame between the two failures means the node still decodes', () => {
    const { ledger } = rig()
    fail(ledger, 1)
    ledger.observe('mac', 3, 'first-frame')
    expect(fail(ledger, 2)).toBeNull()
  })

  it('a failure older than the pairing window does not count', () => {
    const { ledger, advance } = rig()
    fail(ledger, 1)
    advance(NODE_DECODE_FAILURE_WINDOW_MS + 1)
    expect(fail(ledger, 2)).toBeNull()
  })

  it('nodes are judged independently', () => {
    const { ledger } = rig()
    ledger.observe('a', 1, 'no-first-frame')
    expect(ledger.observe('b', 2, 'no-first-frame')).toBeNull()
  })
})

describe('NodeDecodeFailureLedger — a silent source is not the node', () => {
  it('no-source-data never counts toward the pair', () => {
    const { ledger } = rig()
    ledger.observe('mac', 1, 'no-source-data')
    ledger.observe('mac', 2, 'no-source-data')
    expect(ledger.isExcluded('mac')).toBe(false)
    // and does not complete a pair begun by a real decode failure
    fail(ledger, 3)
    expect(ledger.observe('mac', 4, 'no-source-data')).toBeNull()
    expect(ledger.isExcluded('mac')).toBe(false)
  })

  it('an episode is not extended by a silent source after the window', () => {
    const { ledger, advance } = rig()
    fail(ledger, 1)
    fail(ledger, 2)
    advance(2 * MIN + 1)
    expect(ledger.observe('mac', 1, 'no-source-data')).toBeNull()
    expect(ledger.isExcluded('mac')).toBe(false)
    expect(fail(ledger, 1)).toMatchObject({ kind: 'excluded', step: 2, windowMs: 4 * MIN })
  })

  it('forget readmits a node at once and starts its history over', () => {
    const { ledger } = rig()
    fail(ledger, 1)
    fail(ledger, 2)
    expect(ledger.isExcluded('mac')).toBe(true)
    ledger.forget('mac')
    expect(ledger.isExcluded('mac')).toBe(false)
    expect(fail(ledger, 1)).toBeNull()
  })
})

describe('NodeDecodeFailureLedger — an episode that outlives a runner start or a restart', () => {
  it('readmit puts the node back in placement but keeps the step: the next failure is the next window, not a new episode', () => {
    const { ledger } = rig()
    fail(ledger, 1)
    fail(ledger, 2)
    ledger.readmit('mac')
    expect(ledger.isExcluded('mac')).toBe(false)
    expect(fail(ledger, 1)).toMatchObject({
      kind: 'excluded',
      step: 2,
      windowMs: 4 * MIN,
      firstOfEpisode: false,
    })
  })

  it('readmit of an unknown node, or one with no episode, creates nothing', () => {
    const { ledger } = rig()
    ledger.readmit('nobody')
    expect(ledger.snapshot('nobody')).toBeNull()
    fail(ledger, 1)
    ledger.readmit('mac')
    expect(ledger.snapshot('mac')).toBeNull()
  })

  it('a restored episode keeps excluding until its time, then retries with the step it had', () => {
    const { ledger, advance } = rig()
    const until = 1_000_000 + 4 * MIN
    ledger.restore('mac', { step: 2, excludedUntil: until })
    expect(ledger.isExcluded('mac')).toBe(true)
    expect(ledger.snapshot('mac')).toEqual({ step: 2, excludedUntil: until })
    advance(4 * MIN)
    expect(ledger.isExcluded('mac')).toBe(false)
    expect(fail(ledger, 1)).toMatchObject({ step: 3, windowMs: 8 * MIN, firstOfEpisode: false })
  })

  it('a restored episode whose window already ended is readmitted without announcing it again', () => {
    const { ledger } = rig()
    ledger.restore('mac', { step: 1, excludedUntil: 1_000_000 - 1 })
    expect(ledger.isExcluded('mac')).toBe(false)
    expect(ledger.takeReadmitted()).toEqual([])
  })

  it('a first frame clears a restored episode', () => {
    const { ledger } = rig()
    ledger.restore('mac', { step: 2, excludedUntil: 1_000_000 + MIN })
    expect(ledger.observe('mac', 1, 'first-frame')).toEqual({ kind: 'recovered' })
    expect(ledger.snapshot('mac')).toBeNull()
  })
})

describe('foldDecodeJournal', () => {
  type Outcome = 'first-frame' | 'no-first-frame' | 'no-source-data'
  const entry = (seq: number, deviceId: number, outcome: Outcome) => ({
    seq,
    deviceId,
    outcome,
    backend: 'videotoolbox',
  })
  const answer = (epoch: string, headSeq: number, recent: ReturnType<typeof entry>[]) => ({
    epoch,
    headSeq,
    recent,
  })

  it('the first answer only seeds: old history never excludes a node', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>()
    const out = foldDecodeJournal(
      ledger,
      pos,
      'mac',
      answer('a', 2, [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')]),
    )
    expect(out).toEqual([])
    expect(ledger.isExcluded('mac')).toBe(false)
  })

  it('a census that was missed loses nothing: the next one carries the entries', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>()
    foldDecodeJournal(ledger, pos, 'mac', answer('a', 0, []))
    const both = [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')]
    const out = foldDecodeJournal(ledger, pos, 'mac', answer('a', 2, both))
    expect(out).toHaveLength(1)
    expect(out[0]?.transition).toMatchObject({ kind: 'excluded', firstOfEpisode: true })
    // the same journal read again folds nothing twice
    expect(foldDecodeJournal(ledger, pos, 'mac', answer('a', 2, both))).toEqual([])
  })

  it('a new epoch is a restarted runner: the node is re-admitted with its step, and read from its start', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>([['mac', { epoch: 'old', seq: 50 }]])
    fail(ledger, 8)
    fail(ledger, 9)
    expect(ledger.isExcluded('mac')).toBe(true)
    const out = foldDecodeJournal(
      ledger,
      pos,
      'mac',
      answer('new', 2, [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')]),
    )
    // The step survives: the failure is the NEXT window of the same episode, not a new one.
    expect(out).toHaveLength(1)
    expect(out[0]?.transition).toMatchObject({ kind: 'excluded', firstOfEpisode: false, step: 2 })
  })

  it('a first frame at the start of a new epoch closes the episode', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>([['mac', { epoch: 'old', seq: 50 }]])
    fail(ledger, 8)
    fail(ledger, 9)
    const out = foldDecodeJournal(
      ledger,
      pos,
      'mac',
      answer('new', 1, [entry(1, 1, 'first-frame')]),
    )
    expect(out[0]?.transition).toEqual({ kind: 'recovered' })
    expect(ledger.snapshot('mac')).toBeNull()
  })

  it('a head that merely went backwards inside one epoch is NOT a restart', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>([['mac', { epoch: 'a', seq: 50 }]])
    const out = foldDecodeJournal(
      ledger,
      pos,
      'mac',
      answer('a', 2, [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')]),
    )
    expect(out).toEqual([])
  })

  it('a silent-source entry folds to nothing', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>()
    foldDecodeJournal(ledger, pos, 'mac', answer('a', 0, []))
    const out = foldDecodeJournal(
      ledger,
      pos,
      'mac',
      answer('a', 2, [entry(1, 1, 'no-source-data'), entry(2, 2, 'no-source-data')]),
    )
    expect(out).toEqual([])
  })

  it('a folded transition names the journal entry that caused it', () => {
    const { ledger } = rig()
    const pos = new Map<string, DecodeJournalPosition>()
    foldDecodeJournal(ledger, pos, 'mac', answer('a', 0, []))
    const out = foldDecodeJournal(
      ledger,
      pos,
      'mac',
      answer('a', 7, [entry(5, 1, 'no-first-frame'), entry(7, 2, 'no-first-frame')]),
    )
    expect(out[0]?.seq).toBe(7)
  })
})
