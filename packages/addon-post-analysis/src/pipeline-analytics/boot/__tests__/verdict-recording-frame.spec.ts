import type { RetrainCollection } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import {
  VERDICT_COLLECTION_NAME,
  addVerdictFrameFromBytes,
  addVerdictFrameFromRecording,
  type VerdictBytesApi,
  type VerdictFrameApi,
} from '../verdict-recording-frame.js'

const col = (id: string, name: string): RetrainCollection => ({
  id,
  name,
  createdAt: 1,
  frameCount: 0,
})

function fakeApi(collections: RetrainCollection[]) {
  const added: Parameters<VerdictFrameApi['addRetrainFrameFromRecording']>[0][] = []
  const create = vi.fn(async (name: string) => {
    const collection = col('new-1', name)
    collections.push(collection)
    return { kind: 'created' as const, collection }
  })
  const api: VerdictFrameApi = {
    listRetrainCollections: async () => collections,
    createRetrainCollection: create,
    addRetrainFrameFromRecording: async (input) => {
      added.push(input)
      return { kind: 'added' as const }
    },
  }
  return { api, added, create }
}

describe('addVerdictFrameFromRecording', () => {
  it('creates the collection on first need and reuses it afterwards', async () => {
    const { api, added, create } = fakeApi([col('other', 'Porch')])
    const log = makeSilentLogger()
    expect(await addVerdictFrameFromRecording(api, log, { deviceId: 5, epochMs: 10 })).toEqual({
      ok: true,
    })
    await addVerdictFrameFromRecording(api, log, { deviceId: 5, epochMs: 20 })
    expect(create).toHaveBeenCalledTimes(1)
    expect(added.map((a) => a.collectionId)).toEqual(['new-1', 'new-1'])
  })

  it('sends the frozen subject to the still as its verdict subject', async () => {
    const { api, added } = fakeApi([col('mine', VERDICT_COLLECTION_NAME)])
    const subject = {
      trackId: 'trk-dog',
      className: 'dog',
      bbox: { x: 0.5, y: 0.25, w: 0.1, h: 0.5 },
      verdict: 'wrong' as const,
    }
    await addVerdictFrameFromRecording(api, makeSilentLogger(), {
      deviceId: 5,
      epochMs: 10,
      subject,
    })
    expect(added[0]?.verdictSubject).toEqual(subject)
  })

  it('stores and lists the recording frame of a verdict subject frozen without a box', async () => {
    const { api, added } = fakeApi([col('mine', VERDICT_COLLECTION_NAME)])
    const subject = { trackId: 'trk-walk', className: 'person', verdict: 'correct' as const }
    expect(
      await addVerdictFrameFromRecording(api, makeSilentLogger(), {
        deviceId: 5,
        epochMs: 10,
        subject,
      }),
    ).toEqual({ ok: true })
    expect(added).toHaveLength(1)
    expect(added[0]?.verdictSubject).toEqual(subject)
  })

  it('adopts an existing collection by name, case-insensitively, without creating', async () => {
    const { api, added, create } = fakeApi([col('mine', VERDICT_COLLECTION_NAME.toUpperCase())])
    await addVerdictFrameFromRecording(api, makeSilentLogger(), { deviceId: 5, epochMs: 10 })
    expect(create).not.toHaveBeenCalled()
    expect(added[0]?.collectionId).toBe('mine')
  })

  it('names a recording refusal', async () => {
    const { api } = fakeApi([col('mine', VERDICT_COLLECTION_NAME)])
    const refusing: VerdictFrameApi = {
      ...api,
      addRetrainFrameFromRecording: async () => ({
        kind: 'refused',
        reason: 'still-unavailable',
        detail: 'gap',
      }),
    }
    expect(
      await addVerdictFrameFromRecording(refusing, makeSilentLogger(), {
        deviceId: 5,
        epochMs: 10,
      }),
    ).toEqual({ ok: false, reason: 'still-unavailable', detail: 'gap' })
  })
})

describe('addVerdictFrameFromBytes (planning#1499)', () => {
  const subject = {
    trackId: 'trk-a',
    className: 'person',
    verdict: 'wrong' as const,
  }

  it('lands the held bytes in the verdict collection with the subject, reading no recording', async () => {
    const collections = [col('mine', VERDICT_COLLECTION_NAME)]
    const added: Parameters<VerdictBytesApi['addRetrainFrameFromBytes']>[0][] = []
    const bytes = Buffer.from([1, 2, 3])
    const outcome = await addVerdictFrameFromBytes(
      {
        listRetrainCollections: async () => collections,
        createRetrainCollection: vi.fn(),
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
