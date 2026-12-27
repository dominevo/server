/**
 * Where the frame of a notification verdict lands: the clean frame the
 * notification froze (its review set) goes into ONE retrain collection,
 * "Notification verdicts" — camera-agnostic, created on first need.
 *
 * The collection is found by NAME on every call (names are unique,
 * case-insensitively, so a lookup never finds two, and a create racing a
 * create answers `duplicate-name`, which is re-listed). Nothing is cached, so
 * a collection the operator renamed or deleted is simply found or created
 * again.
 */

import type {
  IScopedLogger,
  RetrainCollection,
  RetrainCountVerdict,
  RetrainVerdictSubject,
} from '@dominevo/types'
import type {
  NcVerdictFrameInput,
  NcVerdictFrameOutcome,
} from '../../notification-center/center-deps.js'

export const VERDICT_COLLECTION_NAME = 'Notification verdicts'

/** The slice a frozen frame's landing calls: the collections, and the in-process bytes door. */
export interface VerdictBytesApi {
  listRetrainCollections(): Promise<readonly RetrainCollection[]>
  createRetrainCollection(
    name: string,
  ): Promise<
    | { readonly kind: 'created'; readonly collection: RetrainCollection }
    | { readonly kind: 'refused'; readonly reason: 'empty-name' | 'duplicate-name' }
  >
  /** Whether the camera may hold the frame of one more count (see `retrain/count-frame-budget.ts`). */
  hasRoomForCountFrame(input: {
    readonly deviceId: number
    readonly epochMs: number
  }): Promise<boolean>
  addRetrainFrameFromBytes(input: {
    readonly collectionId: string
    readonly deviceId: number
    readonly epochMs: number
    readonly bytes: Buffer
    readonly verdictSubject?: RetrainVerdictSubject
    readonly countVerdict?: RetrainCountVerdict
  }): Promise<
    | { readonly kind: 'added' }
    | {
        readonly kind: 'refused'
        readonly reason:
          | 'unknown-collection'
          | 'still-unavailable'
          | 'still-busy'
          | 'unreadable-image'
          | 'write-failed'
        readonly detail?: string
      }
  >
}

async function findOrCreate(
  api: Pick<VerdictBytesApi, 'listRetrainCollections' | 'createRetrainCollection'>,
): Promise<string | null> {
  const wanted = VERDICT_COLLECTION_NAME.toLowerCase()
  const find = async (): Promise<string | null> =>
    (await api.listRetrainCollections()).find((c) => c.name.toLowerCase() === wanted)?.id ?? null
  const existing = await find()
  if (existing !== null) return existing
  const created = await api.createRetrainCollection(VERDICT_COLLECTION_NAME)
  if (created.kind === 'created') return created.collection.id
  // A concurrent create won the name: the collection exists now.
  return created.reason === 'duplicate-name' ? find() : null
}

/** A frozen review frame into the verdict collection: no recording is read, no cap carries the bytes. */
export async function addVerdictFrameFromBytes(
  api: VerdictBytesApi,
  logger: IScopedLogger,
  input: NcVerdictFrameInput,
): Promise<NcVerdictFrameOutcome> {
  // The frame of a box was let in by the mark on its track; a count marks none.
  if ('countVerdict' in input && !(await api.hasRoomForCountFrame(input))) {
    logger.warn('count frame not kept — the camera holds all the training frames it may', {
      tags: { deviceId: input.deviceId },
      meta: { epochMs: input.epochMs },
    })
    return { ok: false, reason: 'budget' }
  }
  const collectionId = await findOrCreate(api)
  if (collectionId === null) {
    logger.warn('verdict frame dropped — the "Notification verdicts" collection is unavailable', {
      tags: { deviceId: input.deviceId },
    })
    return { ok: false, reason: 'failed', detail: 'collection-unavailable' }
  }
  const result = await api.addRetrainFrameFromBytes({
    collectionId,
    deviceId: input.deviceId,
    epochMs: input.epochMs,
    bytes: input.bytes,
    ...('subject' in input
      ? { verdictSubject: input.subject }
      : { countVerdict: input.countVerdict }),
  })
  if (result.kind === 'added') return { ok: true }
  const reason =
    result.reason === 'still-unavailable' || result.reason === 'still-busy'
      ? result.reason
      : 'failed'
  return { ok: false, reason, detail: result.detail ?? result.reason }
}
