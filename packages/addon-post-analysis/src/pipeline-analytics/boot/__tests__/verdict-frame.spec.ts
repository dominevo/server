import type { RetrainCollection } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { type LogLine, makeRecordingLogger } from '../../__tests__/boot-analytics.js'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import {
  VERDICT_COLLECTION_NAME,
  addVerdictFrameFromBytes,
  type VerdictBytesApi,
} from '../verdict-frame.js'

const col = (id: string, name: string): RetrainCollection => ({
  id,
  name,
  createdAt: 1,
  frameCount: 0,
})

function fakeApi(collections: RetrainCollection[], room = true) {
  const added: Parameters<VerdictBytesApi['addRetrainFrameFromBytes']>[0][] = []
  const create = vi.fn(async (name: string) => {
    const collection = col('new-1', name)
    collections.push(collection)
    return { kind: 'created' as const, collection }
  })
  const api: VerdictBytesApi = {
    listRetrainCollections: async () => collections,
    createRetrainCollection: create,
    hasRoomForCountFrame: async () => room,
    addRetrainFrameFromBytes: async (input) => {
      added.push(input)
      return { kind: 'added' as const }
    },
  }
  return { api, added, create }
}

describe('addVerdictFrameFromBytes (planning#1499)', () => {
  const subject = {
    trackId: 'trk-a',
    className: 'person',
    verdict: 'wrong' as const,
  }

  const frame = { deviceId: 5, epochMs: 10, bytes: Buffer.from([1]), subject }

  it('creates the collection on first need and reuses it afterwards', async () => {
    const { api, added, create } = fakeApi([col('other', 'Porch')])
    const log = makeSilentLogger()
    expect(await addVerdictFrameFromBytes(api, log, frame)).toEqual({ ok: true })
    await addVerdictFrameFromBytes(api, log, { ...frame, epochMs: 20 })
    expect(create).toHaveBeenCalledTimes(1)
    expect(added.map((a) => a.collectionId)).toEqual(['new-1', 'new-1'])
  })

  it('lands the report of a count in the same collection, with no subject', async () => {
    const { api, added } = fakeApi([col('mine', VERDICT_COLLECTION_NAME)])
    const { subject: _none, ...rest } = frame
    const countVerdict = { reportId: 'r1', right: true, counted: 1, at: 10 }
    await addVerdictFrameFromBytes(api, makeSilentLogger(), { ...rest, countVerdict })
    expect(added).toEqual([{ collectionId: 'mine', ...rest, countVerdict }])
  })

  it('takes no frame of a count from a camera with no room left, and says so', async () => {
    const { api, added, create } = fakeApi([], false)
    const { subject: _none, ...rest } = frame
    const lines: LogLine[] = []
    const countVerdict = { reportId: 'r1', right: true, counted: 1, at: 10 }
    expect(
      await addVerdictFrameFromBytes(api, makeRecordingLogger(lines), { ...rest, countVerdict }),
    ).toEqual({ ok: false, reason: 'budget' })
    expect(added).toEqual([])
    expect(create).not.toHaveBeenCalled()
    expect(lines[0]?.extras).toMatchObject({ tags: { deviceId: 5 } })
    // The frame of a box was judged by the mark on its track.
    expect(await addVerdictFrameFromBytes(api, makeSilentLogger(), frame)).toEqual({ ok: true })
  })

  it('adopts an existing collection by name, case-insensitively, without creating', async () => {
    const { api, added, create } = fakeApi([col('mine', VERDICT_COLLECTION_NAME.toUpperCase())])
    await addVerdictFrameFromBytes(api, makeSilentLogger(), frame)
    expect(create).not.toHaveBeenCalled()
    expect(added[0]?.collectionId).toBe('mine')
  })

  it('lands the held bytes in the verdict collection with the subject, reading no recording', async () => {
    const collections = [col('mine', VERDICT_COLLECTION_NAME)]
    const added: Parameters<VerdictBytesApi['addRetrainFrameFromBytes']>[0][] = []
    const bytes = Buffer.from([1, 2, 3])
    const outcome = await addVerdictFrameFromBytes(
      {
        listRetrainCollections: async () => collections,
        createRetrainCollection: vi.fn(),
        hasRoomForCountFrame: async () => true,
        addRetrainFrameFromBytes: async (input) => {
          added.push(input)
          return { kind: 'added' as const }
        },
      },
      makeSilentLogger(),
      { deviceId: 5, epochMs: 10, bytes, subject },
    )
    expect(outcome).toEqual({ ok: true })
    expect(added).toEqual([
      { collectionId: 'mine', deviceId: 5, epochMs: 10, bytes, verdictSubject: subject },
    ])
  })

  it('names a refusal instead of dropping it', async () => {
    const outcome = await addVerdictFrameFromBytes(
      {
        listRetrainCollections: async () => [col('mine', VERDICT_COLLECTION_NAME)],
        createRetrainCollection: vi.fn(),
        hasRoomForCountFrame: async () => true,
        addRetrainFrameFromBytes: async () => ({
          kind: 'refused' as const,
          reason: 'write-failed' as const,
        }),
      },
      makeSilentLogger(),
      { deviceId: 5, epochMs: 10, bytes: Buffer.from([1]), subject },
    )
    expect(outcome).toEqual({ ok: false, reason: 'failed', detail: 'write-failed' })
  })
})
