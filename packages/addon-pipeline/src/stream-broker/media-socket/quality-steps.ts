import {
  type BrokerConsumerAttribution,
  CAM_PROFILE_ORDER,
  type EgressTranscodeRequest,
  type MediaAccept,
  type ProfileSlot,
} from '@dominevo/types'
import type {
  LivePictures,
  LiveOpenRequest,
  QualityStep,
  QualitySteps,
  ServedPicture,
  StepOpening,
  StepRefusal,
} from '../media-session/index.js'
import { VIEWPORT_TILE_MAX_PX } from '../webrtc/adaptive-tier.js'
import { reduceProfileForTranscodeDown } from '../webrtc/broker-webrtc-server.js'
import type { ResolvedTierSlot } from '../webrtc/resolve-tier-slot.js'
import { WEBRTC_FALLBACK_PROFILE } from '../webrtc/webrtc-fallback-profile.js'
import { chooseCodec } from './codec-table.js'
import { type ViewRequests, viewRequestsOf } from './converted-pictures.js'
import type { HeldSource, SourceHolder } from './held-source.js'
import type { MediaLiveSources } from './live-sources.js'

const CONVERTED_KBPS = WEBRTC_FALLBACK_PROFILE.video.bitrateKbps ?? null
const SMALLEST_KBPS =
  reduceProfileForTranscodeDown(WEBRTC_FALLBACK_PROFILE).video.bitrateKbps ?? null

/** The streams of a camera, the best first. One that serves two qualities is named by the better. */
export type QualityLadder = readonly [ResolvedTierSlot, ...ResolvedTierSlot[]]

export function qualityLadder(
  slots: readonly ProfileSlot[],
  deviceId: number,
): QualityLadder | null {
  const [best, ...rest] = CAM_PROFILE_ORDER.flatMap((profile) => {
    const slot = slots.find((one) => one.deviceId === deviceId && one.profile === profile)
    const camStreamId = slot?.sourceCamStreamId ?? null
    return camStreamId === null ? [] : [{ profile, camStreamId }]
  }).filter(
    ({ camStreamId }, index, all) =>
      all.findIndex((other) => other.camStreamId === camStreamId) === index,
  )
  return best === undefined ? null : [best, ...rest]
}

export const lowestOf = (ladder: QualityLadder): ResolvedTierSlot => ladder.at(-1) ?? ladder[0]

/**
 * The conversions of "Automatic" are those of the WebRTC view, which are not shaped to the source:
 * two viewers of a camera at one step share one encoder, whatever carries their pictures.
 */
export const autoRequestsOf = (
  deviceId: number,
  camStreamId: string,
  viewer: string,
): ViewRequests =>
  viewRequestsOf({ viewProfile: () => WEBRTC_FALLBACK_PROFILE }, { deviceId, camStreamId, viewer })

export interface QualityStepsDeps {
  readonly sources: MediaLiveSources
  readonly holder: SourceHolder
  readonly attribution: BrokerConsumerAttribution
  readonly viewer: string
  /** `null`: it does not start, or the device does not take what it gives. */
  convert(
    request: EgressTranscodeRequest,
    accept: MediaAccept,
    signal: AbortSignal,
  ): Promise<LivePictures | null>
}

/** A view that small shows no more than the lowest quality has, as on the WebRTC view. */
const isTile = ({ view }: LiveOpenRequest): boolean =>
  view !== undefined && Math.max(view.width, view.height) < VIEWPORT_TILE_MAX_PX

const refused = (refusal: StepRefusal): StepOpening => ({ ok: false, refusal })
const UNAVAILABLE = refused({ why: 'unavailable' })

const heard = (before: MediaAccept, { yes, no }: MediaAccept): MediaAccept => {
  const isNew = (codec: string): boolean => ![...yes, ...no].includes(codec)
  return { yes: [...before.yes.filter(isNew), ...yes], no: [...before.no.filter(isNew), ...no] }
}

/** The steps of one stream that was opened with `auto` (D1316). */
export function createQualitySteps(
  deps: QualityStepsDeps,
  request: LiveOpenRequest,
  ladder: QualityLadder,
  /** What the stream starts with. */
  first: ServedPicture,
): QualitySteps {
  const { sources, holder, attribution, viewer, convert } = deps
  const { conversions } = sources
  const { camera: deviceId } = request
  const lowest = lowestOf(ladder)
  const steps = isTile(request) ? [lowest] : ladder
  let accept: MediaAccept = request.accept
  /** How each quality is shown, once it was. */
  const shownAs = new Map<ResolvedTierSlot['profile'], ServedPicture['codecPath']>([
    [lowest.profile, first.codecPath],
  ])

  const requestsOf = ({ camStreamId }: ResolvedTierSlot): ViewRequests =>
    autoRequestsOf(deviceId, camStreamId, viewer)

  const kbps = (step: QualityStep): number | null => {
    if (step === 'smallest') return SMALLEST_KBPS
    const slot = ladder.find(({ profile }) => profile === step)
    if (slot === undefined) return null
    return shownAs.get(step) === 'converted'
      ? CONVERTED_KBPS
      : sources.rungKbps(deviceId, slot.camStreamId)
  }

  const converted = async (
    asked: EgressTranscodeRequest,
    served: ServedPicture,
    signal: AbortSignal,
  ): Promise<StepOpening> => {
    if (conversions.startsReduced(asked)) return refused({ why: 'detection-busy' })
    const pictures = await convert(asked, accept, signal)
    if (pictures === null) return UNAVAILABLE
    if (!signal.aborted) return { ok: true, served, pictures }
    pictures.release()
    return UNAVAILABLE
  }

  const openSmallest = async (signal: AbortSignal): Promise<StepOpening> => {
    const { small } = requestsOf(lowest)
    const now = kbps(lowest.profile)
    // The camera's own lowest quality is as small as the step under it.
    const isSmaller = now === null || now > (SMALLEST_KBPS ?? 0)
    if (!isSmaller) return UNAVAILABLE
    const served = { served: lowest.profile, codecPath: 'converted', reduced: 'link-slow' } as const
    return converted(small, served, signal)
  }

  const openQuality = async (
    slot: ResolvedTierSlot,
    source: HeldSource,
    signal: AbortSignal,
  ): Promise<StepOpening> => {
    const { profile } = slot
    const choice = chooseCodec(source.codec, accept)
    if (choice.kind === 'as-is') {
      shownAs.set(profile, 'as-is')
      const served = { served: profile, codecPath: 'as-is', reduced: null } as const
      return { ok: true, served, pictures: source.pictures(attribution) }
    }
    try {
      if (choice.kind === 'ask') return refused({ why: 'codec-unasked', codec: choice.codec })
      const under = ladder.slice(ladder.indexOf(slot) + 1)
      const hasLower = under.some((lower) => shownAs.get(lower.profile) === 'as-is')
      // A stream that is taken as it is, is preferred to a conversion here as in the opener.
      if (choice.kind === 'lower-stream' && hasLower) return refused({ why: 'not-taken' })
      shownAs.set(profile, 'converted')
      const served = { served: profile, codecPath: 'converted', reduced: null } as const
      return await converted(requestsOf(slot).full, served, signal)
    } finally {
      source.release()
    }
  }

  const open = async (step: QualityStep, signal: AbortSignal): Promise<StepOpening> => {
    const slot = step === 'smallest' ? lowest : steps.find(({ profile }) => profile === step)
    if (slot === undefined) return UNAVAILABLE
    // Nobody asked for this by hand: a camera that went to sleep is left alone.
    const { camStreamId } = slot
    const admission = await sources.admit({ deviceId, camStreamId, liveIntent: false })
    if (!admission.admit || signal.aborted) return UNAVAILABLE
    if (step === 'smallest') return openSmallest(signal)
    const source = await holder.hold(deviceId, slot, signal)
    return source === null ? UNAVAILABLE : openQuality(slot, source, signal)
  }

  return {
    tiers: steps.map(({ profile }) => profile),
    start: lowest.profile,
    kbps,
    open,
    answered: (more) => {
      accept = heard(accept, more)
    },
  }
}
