/**
 * test-media: the media of ONE camera, taken NOW, as the paths a rule delivery carries
 * (`notification-rules.produceTestMedia`).
 *
 * A test notification has no detection event, so nothing here reads a track or a stored
 * record. It asks the same producers a rule delivery ends on: a live snapshot for the
 * still, one cut of the broker's clip ring for the gif and the video. The bytes go to the
 * artifact shelf and the call registers ONE `test-<now>` delivery for the user it is for, so
 * the test push proves the real path: each kind by its artifact id and `live/<dlv>` of the
 * test delivery, opened with the phone's device credential. No signed link leaves this addon. The shelf keeps
 * the bytes for its scratch window (about 6 h), shorter than the index's 24 h: a later open
 * reads `expired`.
 *
 * Every requested kind is answered. A kind that cannot be made is a typed refusal, logged
 * with the camera's tag, and never costs the kinds that can. One ask runs at a time per user
 * it is for (an admin's: per camera); a second one is refused `busy`.
 *
 * A new kind is one entry in {@link PRODUCERS}.
 */

import type {
  IScopedLogger,
  NcProduceTestMediaInput,
  NcProduceTestMediaResult,
  NcTestMediaItem,
  NcTestMediaKind,
  NcTestMediaRefusal,
} from '@dominevo/types'
import type { NotificationCenterDeps } from './center-deps.js'
import { type NcDeviceAccess, userMayBeToldAbout } from './device-access.js'
import { isCameraIdentity } from './device-directory.js'
import type { NcDispatcherDeps, NcEventMedia } from './dispatcher.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import { livePathOf } from './live-exchange-plane.js'
import { artifactIdFromPushRef, artifactPushRef } from '@dominevo/types'
import { type DeliveryMediaItem, deliveryKindOf } from './delivery-index.js'

/** How far the test clip reaches back from now, and how long it waits after. */
export const NC_TEST_MEDIA_PRE_ROLL_SEC = 4
export const NC_TEST_MEDIA_POST_ROLL_SEC = 2

/** What the producer reads. Every producer dep is optional: an absent one refuses its kind. */
export interface NcTestMediaDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  /**
   * The in-process device directory. Absent: the camera cannot be checked, so every kind is
   * refused `producer-unavailable`.
   */
  readonly deviceIdentity?: NcDispatcherDeps['deviceIdentity']
  readonly ensureDeviceNames?: NcDispatcherDeps['ensureDeviceNames']
  readonly getDeviceAccess?: NotificationCenterDeps['getDeviceAccess']
  readonly usersWhoSeeDevice?: NotificationCenterDeps['usersWhoSeeDevice']
  readonly getSnapshot?: NotificationCenterDeps['getSnapshot']
  readonly renderEventMedia?: NcDispatcherDeps['renderEventMedia']
  /**
   * Store the bytes in the hub store for the one user the test is for (administrators read it
   * too), answering the artifact id, or null when the store took nothing.
   */
  readonly publishArtifact?: (
    bytes: Uint8Array,
    mime: string,
    deviceId: number,
    readerUserId: string | undefined,
  ) => Promise<string | null>
  /** Where a live reference is registered, as a rule delivery does. Absent: `live` is refused `not-supported`. */
  readonly deliveryIndex?: NcDeliveryIndex
  /** How many seconds this camera's clip ring is asked to retain. 0: nothing to cut. */
  readonly ringRetentionSec: (deviceId: number) => number
  /** The asks still running, by {@link inFlightKeyOf}. Owned by the centre, one per process. */
  readonly inFlight: Set<string>
}

/** Refusals a caller can expect: said once at info. Every other one is a warning. */
const EXPECTED_REFUSALS: ReadonlySet<NcTestMediaRefusal> = new Set([
  'no-access',
  'not-supported',
  'busy',
])

/** One media test at a time per user it is for; an admin's (no audience) per camera. */
function inFlightKeyOf(input: NcProduceTestMediaInput): string {
  return input.audienceUserId !== undefined
    ? `user:${input.audienceUserId}`
    : `camera:${input.cameraDeviceId}`
}

/** One kind's answer before it is given its kind. */
type NcTestMediaOutcome =
  | { readonly status: 'produced'; readonly url: string }
  | { readonly status: 'refused'; readonly reason: NcTestMediaRefusal }

/** One call's shared state: the camera, and the one ring cut the gif and the video share. */
interface NcTestMediaRun {
  readonly deps: NcTestMediaDeps
  readonly deviceId: number
  readonly kinds: readonly NcTestMediaKind[]
  /** Whose live view a `live` kind opens, when anybody's. */
  readonly liveUserId: string | undefined
  /** The one delivery this call registers, for the live reference and the media alike. */
  readonly deliveryId: string
  cut: Promise<NcEventMedia | 'render-failed'> | null
}

type NcTestMediaProducer = (run: NcTestMediaRun) => Promise<NcTestMediaOutcome>

function refused(reason: NcTestMediaRefusal): NcTestMediaOutcome {
  return { status: 'refused', reason }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Publish bytes and answer their push reference, or say why there is none. */
async function linkOf(
  run: NcTestMediaRun,
  bytes: Uint8Array,
  mime: string,
): Promise<NcTestMediaOutcome> {
  const publish = run.deps.publishArtifact
  if (publish === undefined) return refused('store-refused')
  const artifactId = await publish(bytes, mime, run.deviceId, run.liveUserId)
  return artifactId === null
    ? refused('store-refused')
    : { status: 'produced', url: artifactPushRef(artifactId) }
}

const produceImage: NcTestMediaProducer = async (run) => {
  const getSnapshot = run.deps.getSnapshot
  if (getSnapshot === undefined) return refused('not-supported')
  const shot = await getSnapshot(run.deviceId, { force: true })
  if (shot === null || shot.base64.length === 0) return refused('no-snapshot')
  const bytes = new Uint8Array(Buffer.from(shot.base64, 'base64'))
  if (bytes.byteLength === 0) return refused('no-snapshot')
  return linkOf(run, bytes, shot.contentType)
}

/** The ONE cut of this call: both clip kinds read it, so they show the same seconds. */
function cutOf(
  run: NcTestMediaRun,
  render: NonNullable<NcTestMediaDeps['renderEventMedia']>,
): Promise<NcEventMedia | 'render-failed'> {
  run.cut ??= render({
    deviceId: run.deviceId,
    aroundMs: run.deps.now(),
    wantGif: run.kinds.includes('gif'),
    wantMp4: run.kinds.includes('video'),
    preRollSec: NC_TEST_MEDIA_PRE_ROLL_SEC,
    postRollSec: NC_TEST_MEDIA_POST_ROLL_SEC,
  }).catch((err: unknown) => {
    run.deps.logger.warn('test media: the ring cut threw', {
      tags: { deviceId: run.deviceId },
      meta: { error: errorText(err) },
    })
    return 'render-failed' as const
  })
  return run.cut
}

function produceClip(kind: 'gif' | 'video'): NcTestMediaProducer {
  return async (run) => {
    const render = run.deps.renderEventMedia
    if (render === undefined) return refused('not-supported')
    if (!(run.deps.ringRetentionSec(run.deviceId) > 0)) return refused('no-clip-ring')
    const cut = await cutOf(run, render)
    if (cut === 'render-failed') return refused('render-failed')
    const bytes = kind === 'gif' ? cut.gif : cut.mp4
    if (bytes === null || bytes.byteLength === 0) return refused('clip-empty')
    return linkOf(run, bytes, kind === 'gif' ? 'image/gif' : 'video/mp4')
  }
}

/** What each media kind of the test call is on the delivery. */
const DELIVERY_KIND_OF = {
  image: deliveryKindOf('image'),
  gif: deliveryKindOf('gif'),
  video: deliveryKindOf('video'),
} as const

/** The live reference a rule notification carries, registered for the user the test is for. */
const produceLive: NcTestMediaProducer = async (run) => {
  const index = run.deps.deliveryIndex
  if (index === undefined) return refused('not-supported')
  if (run.liveUserId === undefined) return refused('no-access')
  const deliveryId = run.deliveryId
  const ref = index.register({
    deliveryId,
    ownerUserId: run.liveUserId,
    cameraDeviceId: run.deviceId,
    media: [],
  })
  return { status: 'produced', url: livePathOf(ref) }
}

/** The per-kind dispatch. */
const PRODUCERS: Readonly<Record<NcTestMediaKind, NcTestMediaProducer>> = {
  image: produceImage,
  gif: produceClip('gif'),
  video: produceClip('video'),
  live: produceLive,
}

/** May this non-admin user be told about the camera? The delivery's own answer, fail closed. */
async function audienceMaySee(
  deps: NcTestMediaDeps,
  deviceId: number,
  userId: string,
): Promise<boolean> {
  let access: NcDeviceAccess | null = null
  let accessUnreadable = false
  if (deps.getDeviceAccess !== undefined) {
    try {
      access = await deps.getDeviceAccess(deviceId)
    } catch (err: unknown) {
      accessUnreadable = true
      deps.logger.warn('test media: the device ownership could not be read', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
    }
  }
  let visibleTo: ReadonlySet<string> | null = null
  if (deps.usersWhoSeeDevice !== undefined) {
    try {
      visibleTo = new Set(await deps.usersWhoSeeDevice(deviceId, [userId]))
    } catch (err: unknown) {
      deps.logger.warn('test media: who may see the device could not be read', {
        tags: { deviceId },
        meta: { error: errorText(err) },
      })
    }
  }
  // No logger: the refusal is said once, by `produceTestMedia`, in the test's own words.
  return userMayBeToldAbout(
    { deviceId, access, accessUnreadable, visibleTo },
    { id: userId, isAdmin: false },
  )
}

/** Why NOTHING may be produced for this ask, or `null` when the producers may run. */
async function refusalForAll(
  deps: NcTestMediaDeps,
  input: NcProduceTestMediaInput,
): Promise<NcTestMediaRefusal | null> {
  const deviceId = input.cameraDeviceId
  if (
    input.audienceUserId !== undefined &&
    !(await audienceMaySee(deps, deviceId, input.audienceUserId))
  ) {
    return 'no-access'
  }
  if (deps.deviceIdentity === undefined) return 'producer-unavailable'
  await deps.ensureDeviceNames?.()
  const identity = deps.deviceIdentity(deviceId)
  if (identity === undefined) return 'camera-not-found'
  return isCameraIdentity(identity) ? null : 'not-a-camera'
}

async function produceOne(run: NcTestMediaRun, kind: NcTestMediaKind): Promise<NcTestMediaOutcome> {
  try {
    return await PRODUCERS[kind](run)
  } catch (err: unknown) {
    run.deps.logger.warn('test media: the producer threw', {
      tags: { deviceId: run.deviceId },
      meta: { kind, error: errorText(err) },
    })
    return refused('render-failed')
  }
}

function sayRefused(
  deps: NcTestMediaDeps,
  deviceId: number,
  reason: NcTestMediaRefusal,
  kinds: readonly NcTestMediaKind[],
): void {
  const line = { tags: { deviceId }, meta: { kinds: [...kinds], reason } }
  const message = 'test media refused: these kinds are not on the notification'
  if (EXPECTED_REFUSALS.has(reason)) deps.logger.info(message, line)
  else deps.logger.warn(message, line)
}

/** The answer when nothing may be produced: every kind refused for one reason, said once. */
function refuseAll(
  deps: NcTestMediaDeps,
  deviceId: number,
  kinds: readonly NcTestMediaKind[],
  reason: NcTestMediaRefusal,
): NcProduceTestMediaResult {
  sayRefused(deps, deviceId, reason, kinds)
  return { media: kinds.map((kind) => ({ kind, status: 'refused', reason })) }
}

async function produceUnlocked(
  deps: NcTestMediaDeps,
  input: NcProduceTestMediaInput,
  kinds: readonly NcTestMediaKind[],
): Promise<NcProduceTestMediaResult> {
  const deviceId = input.cameraDeviceId
  const blocked = await refusalForAll(deps, input)
  if (blocked !== null) return refuseAll(deps, deviceId, kinds, blocked)
  const liveUserId = input.liveUserId ?? input.audienceUserId
  // One id per call: the live reference and the media paths name the same delivery.
  const deliveryId = `test-${deps.now()}`
  const run: NcTestMediaRun = { deps, deviceId, kinds, liveUserId, deliveryId, cut: null }
  const produced: NcTestMediaItem[] = []
  for (const kind of kinds) {
    const outcome = await produceOne(run, kind)
    if (outcome.status === 'refused') sayRefused(deps, deviceId, outcome.reason, [kind])
    produced.push({ kind, ...outcome })
  }
  return { media: nameByDelivery(run, produced) }
}

/**
 * The shelf links of the media kinds become the delivery's paths: the artifact ids go in the
 * index under the user the test is for, and only the path leaves. A kind with nobody to own it,
 * or whose link names no artifact, is refused and said.
 */
function nameByDelivery(run: NcTestMediaRun, items: readonly NcTestMediaItem[]): NcTestMediaItem[] {
  const { deps, deviceId } = run
  const media: DeliveryMediaItem[] = []
  const settled = items.map((item): NcTestMediaItem => {
    if (item.kind === 'live' || item.status !== 'produced') return item
    const kind = DELIVERY_KIND_OF[item.kind]
    const artifactId = idOfProduced(item)
    const reason: NcTestMediaRefusal | null =
      deps.deliveryIndex === undefined
        ? 'not-supported'
        : run.liveUserId === undefined
          ? 'no-access'
          : kind === null || artifactId === null
            ? 'render-failed'
            : null
    if (reason !== null || kind === null || artifactId === null) {
      const why = reason ?? 'render-failed'
      sayRefused(deps, deviceId, why, [item.kind])
      return { kind: item.kind, status: 'refused', reason: why }
    }
    media.push({ kind, artifactId })
    return item
  })
  const index = deps.deliveryIndex
  if (index === undefined || run.liveUserId === undefined || media.length === 0) {
    if (items.some((item) => item.kind !== 'live')) {
      deps.logger.debug('test media: no delivery registered, so no media path is answered', {
        tags: { deviceId },
        meta: {
          reason:
            index === undefined
              ? 'no-index'
              : run.liveUserId === undefined
                ? 'no-owner'
                : 'nothing-produced',
        },
      })
    }
    return settled
  }
  const deliveryId = run.deliveryId
  index.register({ deliveryId, ownerUserId: run.liveUserId, cameraDeviceId: deviceId, media })
  return settled
}

/** The artifact id a produced item names: its `artifact:<id>` push reference, or null. */
function idOfProduced(item: { readonly url: string }): string | null {
  return artifactIdFromPushRef(item.url)
}

export async function produceTestMedia(
  deps: NcTestMediaDeps,
  input: NcProduceTestMediaInput,
): Promise<NcProduceTestMediaResult> {
  const kinds = [...new Set(input.kinds)]
  const key = inFlightKeyOf(input)
  if (deps.inFlight.has(key)) return refuseAll(deps, input.cameraDeviceId, kinds, 'busy')
  deps.inFlight.add(key)
  try {
    return await produceUnlocked(deps, input, kinds)
  } finally {
    deps.inFlight.delete(key)
  }
}
