/** planning#1499: one answer per box, claimed under the set's lock, and a button after the bar is refused. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { InMemoryRecords, RetrainVerdictSubject } from '@dominevo/types'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcTextCatalog } from '../text-catalog.js'
import {
  answerBox,
  answerForGrant,
  answersOfBox,
  type NcReviewAnswerDeps,
  type NcReviewAnswerBy,
} from '../review-answers.js'
import { buildReviewSet } from '../review-set.js'
import { NcReviewSetStore, type ReviewSetBlobs } from '../review-set-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const NOW = 1_766_480_000_000
const BY: NcReviewAnswerBy = { userId: 'u1', ruleId: 'r1', ruleName: 'Front door' }

let world: InMemoryRecords
let blobs: Map<string, Buffer>

const fakeBlobs: ReviewSetBlobs = {
  write: async (d, id, b) => {
    blobs.set(`${d}/${id}`, b)
  },
  read: async (d, id) => {
    const b = blobs.get(`${d}/${id}`)
    if (b === undefined) throw new Error('missing')
    return b
  },
  delete: async (d, id) => {
    blobs.delete(`${d}/${id}`)
  },
}

interface Harness {
  readonly deps: NcReviewAnswerDeps
  readonly sets: NcReviewSetStore
  readonly landed: { bytes: Buffer; subject: RetrainVerdictSubject }[]
  readonly recorded: { trackId: string; verdict: string; suggestedClass?: string }[]
  readonly setId: string
}

async function harness(
  over: {
    mark?: NcReviewAnswerDeps['markTrackForRetrain']
    land?: NcReviewAnswerDeps['addVerdictFrameFromBytes']
  } = {},
): Promise<Harness> {
  const sets = new NcReviewSetStore({
    records: world.records,
    logger: makeSilentLogger(),
    blobs: fakeBlobs,
    now: () => NOW,
  })
  const built = buildReviewSet({
    recordId: 'rec-1',
    deviceId: 12,
    subjectTrackId: 't1',
    at: NOW,
    width: 100,
    height: 50,
    tracks: [
      { trackId: 't1', className: 'person', bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } },
      { trackId: 't2', className: 'dog', bbox: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 } },
    ],
    zones: [],
    now: NOW,
  }).row
  await sets.ensure(built, Buffer.from('frame'))
  const landed: Harness['landed'] = []
  const recorded: Harness['recorded'] = []
  const deps: NcReviewAnswerDeps = {
    sets,
    markTrackForRetrain: over.mark ?? (async () => ({ ok: true as const })),
    addVerdictFrameFromBytes:
      over.land ??
      (async (input) => {
        landed.push({ bytes: input.bytes, subject: input.subject })
        return { ok: true as const }
      }),
    verdicts: {
      record: async (row) => {
        recorded.push({
          trackId: row.trackId,
          verdict: row.verdict,
          ...(row.suggestedClass !== undefined ? { suggestedClass: row.suggestedClass } : {}),
        })
      },
    },
    texts: new NcTextCatalog(),
    logger: makeSilentLogger(),
    now: () => NOW,
  }
  return { deps, sets, landed, recorded, setId: built.id }
}

beforeEach(() => {
  world = makeNcRecords()
  blobs = new Map()
})

describe('answerBox', () => {
  it('a retry after the ledger write threw is saved, with one frame for the track and no mark failure (planning#1499)', async () => {
    // A mark on a track that already stages is a no-op, and a frame is keyed by (device, instant,
    // track): the fakes model exactly that, so a duplicate would show as a second key.
    const staging = new Set<string>()
    const frames = new Map<string, string>()
    let ledgerWrites = 0
    const h = await harness({
      mark: async (input) => {
        staging.add(input.trackId)
        return { ok: true as const }
      },
      land: async (input) => {
        frames.set(`${input.deviceId}/${input.epochMs}/${input.subject.trackId}`, 'frame')
        return { ok: true as const }
      },
    })
    const record = h.deps.verdicts.record
    const flaky: NcReviewAnswerDeps = {
      ...h.deps,
      verdicts: {
        record: async (row) => {
          ledgerWrites += 1
          if (ledgerWrites === 1) throw new Error('ledger down')
          await record(row)
        },
      },
    }
    await expect(answerBox(flaky, h.setId, 'b1', 'correct', BY)).rejects.toThrow('ledger down')
    expect((await h.sets.get(h.setId))?.boxes[0]?.answered).toBeNull()
    const retry = await answerBox(flaky, h.setId, 'b1', 'correct', BY)
    expect(retry.status).toBe('saved')
    expect([...staging]).toHaveLength(1)
    expect(frames.size).toBe(1)
    expect(h.recorded).toHaveLength(1)
  })

  it('two simultaneous answers on one box give one saved and one already, and one frame', async () => {
    const h = await harness()
    const [a, b] = await Promise.all([
      answerBox(h.deps, h.setId, 'b1', 'correct', BY),
      answerBox(h.deps, h.setId, 'b1', 'wrong', BY),
    ])
    expect([a.status, b.status].sort()).toEqual(['already', 'saved'])
    expect(h.landed).toHaveLength(1)
    expect(h.recorded).toHaveLength(1)
    const already = a.status === 'already' ? a : b
    expect(already.status).toBe('already')
    if (already.status === 'already')
      expect(already.answered?.answerId).toBe(h.recorded[0]?.verdict)
  })

  it('a different box of the same set answers on its own', async () => {
    const h = await harness()
    const one = await answerBox(h.deps, h.setId, 'b1', 'correct', BY)
    const two = await answerBox(h.deps, h.setId, 'b2', 'wrong-as:person', BY)
    expect(one.status).toBe('saved')
    expect(two.status).toBe('saved')
    expect(h.recorded[1]).toEqual({ trackId: 't2', verdict: 'wrong', suggestedClass: 'person' })
    expect(h.landed[1]?.subject).toMatchObject({
      trackId: 't2',
      className: 'dog',
      verdict: 'wrong',
    })
  })

  it('budget-full leaves the box free: nothing landed, nothing claimed, and it can be answered later', async () => {
    let refuse = true
    const h = await harness({
      mark: async () =>
        refuse ? { ok: false as const, reason: 'budget' as const } : { ok: true as const },
    })
    const first = await answerBox(h.deps, h.setId, 'b1', 'correct', BY)
    expect(first).toMatchObject({ status: 'refused', reason: 'budget' })
    expect(h.landed).toHaveLength(0)
    expect((await h.sets.get(h.setId))?.boxes[0]?.answered).toBeNull()
    refuse = false
    expect((await answerBox(h.deps, h.setId, 'b1', 'correct', BY)).status).toBe('saved')
  })

  it('a frame that could not land leaves the box free', async () => {
    const h = await harness({
      land: async () => ({ ok: false as const, reason: 'failed' as const }),
    })
    expect(await answerBox(h.deps, h.setId, 'b1', 'correct', BY)).toMatchObject({
      status: 'refused',
      reason: 'frame',
    })
    expect((await h.sets.get(h.setId))?.boxes[0]?.answered).toBeNull()
    expect(h.recorded).toHaveLength(0)
  })

  it('names unknown sets, boxes and answers instead of saving them', async () => {
    const h = await harness()
    expect(await answerBox(h.deps, 'nope', 'b1', 'correct', BY)).toMatchObject({
      reason: 'expired',
    })
    expect(await answerBox(h.deps, h.setId, 'b9', 'correct', BY)).toMatchObject({
      reason: 'unknownBox',
    })
    expect(await answerBox(h.deps, h.setId, 'b1', 'wrong-as:person', BY)).toMatchObject({
      reason: 'unknownAnswer',
    })
    expect(h.landed).toHaveLength(0)
  })

  it('box-off lands the frame with the box-off verdict', async () => {
    const h = await harness()
    await answerBox(h.deps, h.setId, 'b1', 'box-off', BY)
    expect(h.recorded[0]?.verdict).toBe('box-off')
    expect(h.landed[0]?.subject.verdict).toBe('box-off')
  })
})

describe('answersOfBox', () => {
  it('offers correct, wrong, then the other classes, never the box own class, with the rest behind more', () => {
    const answers = answersOfBox({ className: 'person' }, new NcTextCatalog())
    expect(answers.map((a) => a.id)).toEqual([
      'correct',
      'wrong',
      'wrong-as:vehicle',
      'wrong-as:animal',
      'wrong-as:package',
      'box-off',
    ])
    expect(answers.find((a) => a.id === 'correct')?.more).toBe(false)
    expect(answers.find((a) => a.id === 'wrong-as:package')?.more).toBe(true)
  })

  it('a sub-class box leaves out its macro class', () => {
    const ids = answersOfBox({ className: 'dog' }, new NcTextCatalog()).map((a) => a.id)
    expect(ids).not.toContain('wrong-as:animal')
    expect(ids).toContain('wrong-as:person')
  })
})

describe('answerForGrant (a push button)', () => {
  const grant = {
    recordId: 'rec-1',
    deviceId: 12,
    trackId: 't1',
    verdict: 'correct' as const,
    userId: 'u1',
    ruleId: 'r1',
    ruleName: 'Front door',
  }

  it('a button after the bar is refused as already answered, and lands nothing', async () => {
    const h = await harness()
    await answerBox(h.deps, h.setId, 'b1', 'wrong', BY)
    const result = await answerForGrant(h.deps, grant)
    expect(result?.status).toBe('already')
    expect(result?.text).toContain('Wrong')
    expect(h.landed).toHaveLength(1)
  })

  it('a first tap answers the box of its track through the same path', async () => {
    const h = await harness()
    expect((await answerForGrant(h.deps, grant))?.status).toBe('saved')
    expect((await h.sets.get(h.setId))?.boxes[0]?.answered?.answerId).toBe('correct')
    expect(h.landed[0]?.subject.trackId).toBe('t1')
  })

  it('no set, no record id, or a track outside the set: the tap keeps its old path (null)', async () => {
    const h = await harness()
    expect(await answerForGrant(h.deps, { ...grant, recordId: 'other' })).toBeNull()
    expect(await answerForGrant(h.deps, { ...grant, trackId: 'zz' })).toBeNull()
    const { recordId: _omit, ...bare } = grant
    expect(await answerForGrant(h.deps, bare)).toBeNull()
  })
})
