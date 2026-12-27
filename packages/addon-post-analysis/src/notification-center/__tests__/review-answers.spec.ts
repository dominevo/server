/** planning#1499: one answer per box, claimed under the set's lock. */

import {
  type InMemoryRecords,
  type RetrainVerdictSubject,
  RetrainVerdictSubjectSchema,
} from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  type NcDetectionVerdictRecord,
  NcDetectionVerdictRecordSchema,
} from '../detection-verdict-ledger.js'
import {
  answerBox,
  answersOfBox,
  type NcReviewAnswerBy,
  type NcReviewAnswerDeps,
} from '../review-answers.js'
import { buildReviewSet } from '../review-set.js'
import { NcReviewSetStore, type ReviewSetBlobs } from '../review-set-store.js'
import { type NcLanguage, NcTextCatalog } from '../text-catalog.js'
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
  /** The ledger rows as handed over, whole. */
  readonly rows: NcDetectionVerdictRecord[]
  readonly setId: string
}

async function harness(
  over: {
    mark?: NcReviewAnswerDeps['markTrackForRetrain']
    land?: NcReviewAnswerDeps['addVerdictFrameFromBytes']
    language?: NcLanguage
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
    trail: [],
    now: NOW,
  }).row
  await sets.ensure(built, Buffer.from('frame'))
  const landed: Harness['landed'] = []
  const recorded: Harness['recorded'] = []
  const rows: NcDetectionVerdictRecord[] = []
  const deps: NcReviewAnswerDeps = {
    sets,
    markTrackForRetrain: over.mark ?? (async () => ({ ok: true as const })),
    addVerdictFrameFromBytes:
      over.land ??
      (async (input) => {
        if ('subject' in input) landed.push({ bytes: input.bytes, subject: input.subject })
        return { ok: true as const }
      }),
    verdicts: {
      record: async (row) => {
        rows.push(row)
        recorded.push({
          trackId: row.trackId,
          verdict: row.verdict,
          ...(row.suggestedClass !== undefined ? { suggestedClass: row.suggestedClass } : {}),
        })
      },
    },
    texts: new NcTextCatalog({ language: over.language ?? 'en' }),
    logger: makeSilentLogger(),
    now: () => NOW,
  }
  return { deps, sets, landed, recorded, rows, setId: built.id }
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
        const about = 'subject' in input ? input.subject.trackId : 'count'
        frames.set(`${input.deviceId}/${input.epochMs}/${about}`, 'frame')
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

  it('keeps what a parcel was judged with beside the answer, and an ordinary box has none (planning#1650)', async () => {
    const bbox = { x: 0.2, y: 0.6, w: 0.1, h: 0.1 }
    const judged = {
      seen: { by: 'detector' as const, at: NOW, score: 0.7, nodeId: 'node-b' },
      check: { package: true, confidence: 0.9, reason: 'a carton' },
    }
    const h = await harness()
    const set = buildReviewSet({
      recordId: 'rec-2',
      deviceId: 12,
      subjectTrackId: 'entry-uuid',
      at: NOW,
      width: 100,
      height: 50,
      tracks: [
        { trackId: 'entry-uuid', className: 'package', confidence: 0.7, bbox },
        { trackId: 't2', className: 'dog', bbox: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 } },
      ],
      subjectJudged: judged,
      zones: [],
      trail: [],
      now: NOW,
    }).row
    await h.sets.ensure(set, Buffer.from('frame'))
    // A parcel no detector tracked has no track to mark: the frame still lands.
    const deps: NcReviewAnswerDeps = {
      ...h.deps,
      markTrackForRetrain: async () => ({ ok: false as const, reason: 'unknown-track' as const }),
    }
    expect((await answerBox(deps, set.id, 'b1', 'wrong', BY)).status).toBe('saved')
    await answerBox(deps, set.id, 'b2', 'correct', BY)
    expect(h.landed[0]?.subject).toMatchObject({
      trackId: 'entry-uuid',
      className: 'package',
      bbox,
      verdict: 'wrong',
    })
    const [parcel, dog] = h.rows.map((r) => NcDetectionVerdictRecordSchema.parse(r))
    expect(parcel?.verdict).toBe('wrong')
    expect(parcel?.judged).toEqual({
      className: 'package',
      label: null,
      score: 0.7,
      bbox,
      ...judged,
    })
    expect(dog).not.toHaveProperty('judged')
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

/**
 * planning#1499. Disarm: validate the id against `answers` only -> the horse is refused; drop the
 * combination check -> the refused cases save; spread the facts into neither row -> the stored cases fail.
 */
describe('answerBox with the labels', () => {
  /** What the two stores keep: a field their schemas do not know would vanish here. */
  const stored = (h: Harness) => ({
    ledger: h.rows.map((r) => NcDetectionVerdictRecordSchema.parse(r)),
    frames: h.landed.map((l) => RetrainVerdictSubjectSchema.parse(l.subject)),
  })

  it('takes an id only the labels list, and says it in words', async () => {
    const h = await harness({ language: 'it' })
    expect(await answerBox(h.deps, h.setId, 'b1', 'wrong-as:carrot', BY)).toMatchObject({
      reason: 'unknownAnswer',
    })
    const saved = await answerBox(h.deps, h.setId, 'b1', 'wrong-as:horse', BY)
    expect(saved).toMatchObject({ status: 'saved', text: 'È: Cavallo' })
    expect(h.recorded[0]).toMatchObject({ verdict: 'wrong', suggestedClass: 'horse' })
    const other = await answerBox(h.deps, h.setId, 'b2', 'wrong-as:animal', BY)
    expect(other).toMatchObject({ status: 'saved', text: 'È: un altro animale' })
  })

  it('another label with an imprecise box stores both, on the ledger, the frame and the set', async () => {
    const h = await harness()
    const saved = await answerBox(h.deps, h.setId, 'b1', 'wrong-as:deer', BY, { boxOff: true })
    expect(saved).toMatchObject({
      status: 'saved',
      text: 'It is: Deer, box imprecise',
      answered: { answerId: 'wrong-as:deer', boxOff: true },
    })
    const { ledger, frames } = stored(h)
    const both = { verdict: 'wrong', suggestedClass: 'deer', boxOff: true }
    expect(ledger[0]).toMatchObject(both)
    expect(frames[0]).toMatchObject(both)
    expect((await h.sets.get(h.setId))?.boxes[0]?.answered).toMatchObject({ boxOff: true })
    const again = await answerBox(h.deps, h.setId, 'b1', 'correct', BY)
    expect(again).toMatchObject({
      status: 'already',
      text: 'Already answered: It is: Deer, box imprecise',
      answered: { boxOff: true },
    })
  })

  it('the right label with an imprecise box is the box-off verdict of today', async () => {
    const h = await harness({ language: 'it' })
    const saved = await answerBox(h.deps, h.setId, 'b1', 'correct', BY, { boxOff: true })
    expect(saved).toMatchObject({
      text: 'Corretto, riquadro impreciso',
      answered: { answerId: 'correct', boxOff: true },
    })
    const { ledger, frames } = stored(h)
    expect(ledger[0]).toMatchObject({ verdict: 'box-off', boxOff: true })
    expect(frames[0]).toMatchObject({ verdict: 'box-off', boxOff: true })
  })

  it('keeps a confirmation nobody touched apart from a chosen one', async () => {
    const h = await harness()
    const silent = await answerBox(h.deps, h.setId, 'b1', 'correct', BY, { untouched: true })
    await answerBox(h.deps, h.setId, 'b2', 'correct', BY)
    expect(silent).toMatchObject({ status: 'saved', text: 'Correct' })
    const { ledger, frames } = stored(h)
    expect(ledger[0]).toMatchObject({ verdict: 'correct', untouched: true })
    expect(frames[0]).toMatchObject({ verdict: 'correct', untouched: true })
    expect((await h.sets.get(h.setId))?.boxes[0]?.answered).toMatchObject({ untouched: true })
    for (const row of [ledger[1], frames[1]]) {
      expect(row).toBeDefined()
      expect(row).not.toHaveProperty('untouched')
      expect(row).not.toHaveProperty('boxOff')
    }
  })

  it('box-off with the fact beside it is said once, and stored as today', async () => {
    const h = await harness()
    const saved = await answerBox(h.deps, h.setId, 'b1', 'box-off', BY, { boxOff: true })
    expect(saved).toMatchObject({ status: 'saved', text: 'Box imprecise' })
    expect(h.rows[0]).toMatchObject({ verdict: 'box-off' })
    expect(h.rows[0]).not.toHaveProperty('boxOff')
  })

  it('refuses the combinations the contract does not have, and leaves the box free', async () => {
    const h = await harness()
    const wrong = [
      ['wrong', { boxOff: true }],
      ['wrong', { untouched: true }],
      ['wrong-as:vehicle', { untouched: true }],
      ['correct', { untouched: true, boxOff: true }],
    ] as const
    for (const [id, facts] of wrong) {
      expect(await answerBox(h.deps, h.setId, 'b1', id, BY, facts)).toMatchObject({
        status: 'refused',
        reason: 'unknownAnswer',
      })
    }
    expect(h.rows).toEqual([])
    expect(h.landed).toEqual([])
    const plain = await answerBox(h.deps, h.setId, 'b1', 'correct', BY, {
      untouched: false,
      boxOff: false,
    })
    expect(plain.status).toBe('saved')
    expect(h.rows[0]).not.toHaveProperty('boxOff')
  })
})
