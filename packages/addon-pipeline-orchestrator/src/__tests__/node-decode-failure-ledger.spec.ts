import { describe, expect, it } from 'vitest'
import { foldDecodeJournal, NodeDecodeFailureLedger } from '../node-decode-failure-ledger.js'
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

describe('foldDecodeJournal', () => {
  const entry = (seq: number, deviceId: number, outcome: 'first-frame' | 'no-first-frame') => ({
    seq,
    deviceId,
    outcome,
    backend: 'videotoolbox',
  })

  it('the first answer only seeds: old history never excludes a node', () => {
    const { ledger } = rig()
    const seqs = new Map<string, number>()
    const out = foldDecodeJournal(ledger, seqs, 'mac', {
      headSeq: 2,
      recent: [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')],
    })
    expect(out).toEqual([])
    expect(ledger.isExcluded('mac')).toBe(false)
  })

  it('a census that was missed loses nothing: the next one carries the entries', () => {
    const { ledger } = rig()
    const seqs = new Map<string, number>()
    foldDecodeJournal(ledger, seqs, 'mac', { headSeq: 0, recent: [] })
    const out = foldDecodeJournal(ledger, seqs, 'mac', {
      headSeq: 2,
      recent: [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')],
    })
    expect(out).toHaveLength(1)
    expect(out[0]?.transition).toMatchObject({ kind: 'excluded', firstOfEpisode: true })
    // the same journal read again folds nothing twice
    expect(
      foldDecodeJournal(ledger, seqs, 'mac', {
        headSeq: 2,
        recent: [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')],
      }),
    ).toEqual([])
  })

  it('a restarted runner (head went backwards) is read from its start', () => {
    const { ledger } = rig()
    const seqs = new Map<string, number>([['mac', 50]])
    const out = foldDecodeJournal(ledger, seqs, 'mac', {
      headSeq: 2,
      recent: [entry(1, 1, 'no-first-frame'), entry(2, 2, 'no-first-frame')],
    })
    expect(out).toHaveLength(1)
  })
})
