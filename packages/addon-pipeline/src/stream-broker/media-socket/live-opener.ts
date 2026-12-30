import {
  type BrokerConsumerAttribution,
  CAM_PROFILE_ORDER,
  type CamProfile,
  type EgressTranscodeRequest,
  errMsg,
  type IScopedLogger,
  type MediaAccept,
  type ProfileSlot,
} from '@dominevo/types'
import type {
  FullPictureLater,
  LiveOpener,
  LiveOpening,
  LiveOpenRequest,
  LivePictures,
  OpeningWait,
  OpenRefusal,
  QualitySteps,
  ServedPicture,
  SoundOnlyOpening,
} from '../media-session/index.js'
import type { JpegAdmission } from '../stream-broker/egress-transcode-manager.js'
import type { RunningConversion } from '../stream-broker/view-conversions.js'
import { type ResolvedTierSlot, resolveTierSlot } from '../webrtc/resolve-tier-slot.js'
import { sameEgressSize } from '../webrtc/transcode-egress-leg.js'
import { chooseCodec, refusedByDevice } from './codec-table.js'
import { convertedPictures, type ViewRequests, viewRequestsOf } from './converted-pictures.js'
import { createSourceHolder, type HeldSource } from './held-source.js'
import type { MediaLiveSources } from './live-sources.js'
import { openSound, openSoundAlone } from './opening-sound.js'
import {
  autoRequestsOf,
  createQualitySteps,
  lowestOf,
  type QualityLadder,
  qualityLadder,
} from './quality-steps.js'
import { readSourceCodec } from './source-codec.js'

export interface LiveOpenerDeps {
  readonly sources: MediaLiveSources
  readonly logger: IScopedLogger
  /** Who is asking, for the list of consumers. */
  readonly attribution: BrokerConsumerAttribution
}

/** One `open` while its picture is looked for. */
interface Asked {
  readonly deviceId: number
  readonly accept: MediaAccept
  readonly slots: readonly ProfileSlot[]
  /** The stream of the quality asked, or the nearest there is. */
  readonly slot: ResolvedTierSlot
  readonly onWait: (wait: OpeningWait) => void
  readonly signal: AbortSignal
  /** The quality is left to the hub. */
  readonly auto: boolean
}

/** A conversion that gives pictures this device takes, or why there is none. */
type Converted =
  | { readonly ok: true; readonly pictures: LivePictures }
  | { readonly ok: false; readonly refusal: OpenRefusal }

type LowerStream =
  | { readonly kind: 'fits'; readonly source: HeldSource }
  | { readonly kind: 'ask'; readonly codec: string }
  | { readonly kind: 'none' }

const refused = (refusal: OpenRefusal): Extract<LiveOpening, { ok: false }> => ({
  ok: false,
  refusal,
})
const NO_SOURCE = refused({ reason: 'source-unavailable', fallback: true })
const unasked = (codec: string): LiveOpening =>
  refused({ reason: 'codec-unasked', fallback: false, codec })

function refusalOf(
  admission: Extract<JpegAdmission, { admit: false }>,
): Extract<LiveOpening, { ok: false }> {
  const reason = admission.reason === 'no-source' ? 'source-unavailable' : admission.reason
  // The other transport asks the same camera the same thing, and gets the same answer.
  const asleep = reason === 'battery-asleep' ? { wakeable: true } : {}
  return refused({ reason, fallback: false, ...asleep })
}

const profilesOf = (slots: readonly ProfileSlot[]): readonly CamProfile[] =>
  slots.filter((slot) => slot.sourceCamStreamId !== null).map((slot) => slot.profile)

/** The stream of a camera that is served first, then the others, each once. */
function streamsFrom(
  slots: readonly ProfileSlot[],
  isFirst: (slot: ProfileSlot) => boolean,
): readonly [string, ...string[]] | null {
  const [first, ...others] = [...slots.filter(isFirst), ...slots.filter((s) => !isFirst(s))]
    .flatMap(({ sourceCamStreamId: id }) => (id === null ? [] : [id]))
    .filter((id, at, all) => all.indexOf(id) === at)
  return first === undefined ? null : [first, ...others]
}

/** The streams of a camera under this one, the best first. */
function lowerSlots({ slots, slot }: Asked): readonly ResolvedTierSlot[] {
  return CAM_PROFILE_ORDER.slice(CAM_PROFILE_ORDER.indexOf(slot.profile) + 1).flatMap((profile) => {
    const camStreamId = slots.find((lower) => lower.profile === profile)?.sourceCamStreamId ?? null
    return camStreamId === null || camStreamId === slot.camStreamId
      ? []
      : [{ profile, camStreamId }]
  })
}

/**
 * Finds the live picture of a camera for a device: as it is, a lower stream, or converted, by the
 * table of the WebRTC view (D1293). While a conversion starts, or cannot start in full because the
 * detection of this node is slow, the best lower stream the device takes is served.
 */
export function createLiveOpener(deps: LiveOpenerDeps): LiveOpener {
  const { sources, logger, attribution } = deps
  const { conversions } = sources
  const holder = createSourceHolder(sources, logger)
  const viewer = attribution.sessionId ?? attribution.kind

  const openingOf = (
    { slots }: Asked,
    served: ServedPicture,
    { attach, release }: LivePictures,
    later?: FullPictureLater,
  ): LiveOpening => ({
    ok: true,
    opened: {
      profiles: [...profilesOf(slots)],
      ...served,
      // Said by {@link withSound}.
      audio: false,
      talk: false,
      recorded: false,
    },
    attach,
    release: () => {
      release()
      // Lets go of what was started for it.
      void later?.full(AbortSignal.abort())
    },
    ...(later === undefined ? {} : { later }),
  })

  /** `null` as well when it cannot be asked for: then it is no answer, and the others still are. */
  const holdLower = async (
    { deviceId, signal }: Asked,
    slot: ResolvedTierSlot,
  ): Promise<HeldSource | null> => {
    try {
      return await holder.hold(deviceId, slot, signal)
    } catch (err) {
      logger.warn('media stream: a lower stream could not be looked at', {
        tags: { deviceId },
        meta: { camStreamId: slot.camStreamId, error: errMsg(err) },
      })
      return null
    }
  }

  /** The best lower H.264 stream the device takes as it is. */
  const lowerStream = async (asked: Asked, mayAsk: boolean): Promise<LowerStream> => {
    for (const slot of lowerSlots(asked)) {
      const source = await holdLower(asked, slot)
      if (source === null) continue
      const choice = chooseCodec(source.codec, asked.accept)
      const known = source.codec?.codec === 'h264' && source.codec.string !== null
      if (known && choice.kind === 'as-is') return { kind: 'fits', source }
      source.release()
      if (known && choice.kind === 'ask' && mayAsk) return choice
    }
    return { kind: 'none' }
  }

  const convert = async (
    { deviceId, accept, signal }: Pick<Asked, 'deviceId' | 'accept' | 'signal'>,
    request: EgressTranscodeRequest,
  ): Promise<Converted> => {
    let conversion: RunningConversion | null = null
    try {
      conversion = await conversions.open(request)
      const reading = await readSourceCodec(conversion.broker, signal)
      reading.release()
      const codec = reading.codec?.string ?? null
      if (codec === null || !refusedByDevice(codec, accept)) {
        return { ok: true, pictures: convertedPictures(conversion, attribution) }
      }
      conversion.release()
      return { ok: false, refusal: { reason: 'codec-unsupported', fallback: false, codec } }
    } catch (err) {
      conversion?.release()
      logger.warn('media stream: the camera could not be converted', {
        tags: { deviceId },
        meta: { tag: request.tag, error: errMsg(err) },
      })
      return { ok: false, refusal: { reason: 'source-unavailable', fallback: true } }
    }
  }

  /**
   * The full conversion, for a stream that shows something else until it is there.
   * @param otherwise what the page is told when it does not come.
   */
  const fullLater = (
    asked: Asked,
    otherwise: ServedPicture,
    start: (signal: AbortSignal) => Promise<Converted | null>,
  ): FullPictureLater => ({
    otherwise,
    full: async (signal) => {
      const converted = await start(signal)
      if (converted === null || !converted.ok) return null
      if (signal.aborted) {
        converted.pictures.release()
        return null
      }
      const served = { served: asked.slot.profile, codecPath: 'converted', reduced: null } as const
      return { served, pictures: converted.pictures }
    },
  })

  const openReduced = async (
    asked: Asked,
    source: HeldSource,
    searched: boolean,
  ): Promise<LiveOpening> => {
    const { full, small } = requestsFor(asked)
    const lower: LowerStream = searched ? { kind: 'none' } : await lowerStream(asked, false)
    source.release()
    const whenFull = async (signal: AbortSignal): Promise<Converted | null> =>
      (await conversions.untilFull(signal)) ? convert({ ...asked, signal }, full) : null
    if (lower.kind === 'fits') {
      conversions.startedReduced(full, 'lower-stream')
      const served = {
        served: lower.source.slot.profile,
        codecPath: 'lower-stream',
        reduced: 'detection-busy',
      } as const
      const later = fullLater(asked, { ...served, reduced: null }, whenFull)
      return openingOf(asked, served, lower.source.pictures(attribution), later)
    }
    conversions.startedReduced(full, 'small-conversion')
    asked.onWait('converting')
    const converted = await convert(asked, small)
    if (!converted.ok) return refused(converted.refusal)
    const served = {
      served: asked.slot.profile,
      codecPath: 'converted',
      reduced: 'detection-busy',
    } as const
    const stays = { ...served, reduced: 'conversion-failed' } as const
    return openingOf(asked, served, converted.pictures, fullLater(asked, stays, whenFull))
  }

  const requestsFor = ({ deviceId, slot: { camStreamId }, auto }: Asked): ViewRequests =>
    auto
      ? autoRequestsOf(deviceId, camStreamId, viewer)
      : viewRequestsOf(sources, { deviceId, camStreamId, viewer })

  /** @param searched the lower streams were looked at already, and none fits. */
  const openConverted = async (
    asked: Asked,
    source: HeldSource,
    searched: boolean,
  ): Promise<LiveOpening> => {
    const { full, small } = requestsFor(asked)
    const isSmall = sameEgressSize(full, small)
    if (!isSmall && conversions.startsReduced(full)) return openReduced(asked, source, searched)
    const ready = conversions.isRunning(full)
    const converting = convert(asked, full).finally(() => source.release())
    const served = { served: asked.slot.profile, codecPath: 'converted', reduced: null } as const
    if (!ready && !searched) {
      const search = lowerStream(asked, false)
      // What is there first is shown. A conversion that failed leaves the lower stream, if any.
      const lower = await Promise.race([
        converting.then((converted) => (converted.ok ? null : search)),
        search,
      ])
      if (lower?.kind === 'fits') {
        const meanwhile = {
          served: lower.source.slot.profile,
          codecPath: 'lower-stream',
          reduced: 'conversion-starting',
        } as const
        const later = fullLater(asked, { ...meanwhile, reduced: null }, () => converting)
        return openingOf(asked, meanwhile, lower.source.pictures(attribution), later)
      }
      if (lower === null) {
        void search.then((late) => (late.kind === 'fits' ? late.source.release() : undefined))
      }
    }
    if (!ready) asked.onWait('converting')
    const converted = await converting
    return converted.ok ? openingOf(asked, served, converted.pictures) : refused(converted.refusal)
  }

  const choose = async (asked: Asked, source: HeldSource): Promise<LiveOpening> => {
    const { slot } = asked
    const choice = chooseCodec(source.codec, asked.accept)
    if (choice.kind === 'as-is') {
      const served = { served: slot.profile, codecPath: 'as-is', reduced: null } as const
      return openingOf(asked, served, source.pictures(attribution))
    }
    if (choice.kind === 'ask') {
      source.release()
      return unasked(choice.codec)
    }
    if (choice.kind === 'convert') return openConverted(asked, source, false)
    const lower = await lowerStream(asked, true)
    if (lower.kind === 'none') return openConverted(asked, source, true)
    source.release()
    if (lower.kind === 'ask') return unasked(lower.codec)
    const served = {
      served: lower.source.slot.profile,
      codecPath: 'lower-stream',
      reduced: null,
    } as const
    return openingOf(asked, served, lower.source.pictures(attribution))
  }

  /** The picture of this stream of the camera, for whoever may see it now. */
  const openSlot = async (asked: Asked, liveIntent: boolean): Promise<LiveOpening> => {
    const { deviceId, slot, signal, onWait } = asked
    const { camStreamId } = slot
    const onWaking = (): void => onWait('waking')
    const admission = await sources.admit({ deviceId, camStreamId, liveIntent, onWaking })
    if (signal.aborted) return NO_SOURCE
    if (!admission.admit) return refusalOf(admission)
    const source = await holder.hold(deviceId, slot, signal)
    if (source === null) return NO_SOURCE
    try {
      return await choose(asked, source)
    } catch (err) {
      source.release()
      throw err
    }
  }

  /** The steps of a stream whose first picture was found. */
  const stepsOf = (
    request: LiveOpenRequest,
    ladder: QualityLadder,
    first: ServedPicture,
  ): QualitySteps => {
    const { camera: deviceId } = request
    return createQualitySteps(
      {
        ...{ sources, holder, attribution, viewer },
        convert: async (wanted, accept, signal) => {
          const converted = await convert({ deviceId, accept, signal }, wanted)
          return converted.ok ? converted.pictures : null
        },
      },
      request,
      ladder,
      first,
    )
  }

  /** The sound of the same camera, once its picture was found: whoever may see it may hear it. */
  const withSound = async (
    { camera: deviceId, audio: wanted }: LiveOpenRequest,
    slots: readonly ProfileSlot[],
    opening: LiveOpening,
    signal: AbortSignal,
  ): Promise<LiveOpening> => {
    if (!opening.ok) return opening
    const { served } = opening.opened
    const camStreamIds = streamsFrom(slots, ({ profile }) => profile === served)
    if (camStreamIds === null) return opening
    const asked = { deviceId, camStreamIds, wanted }
    const { audio, sound } = await openSound(sources.sounds, asked, logger, signal)
    const release = (): void => {
      sound.release()
      opening.release()
    }
    return { ...opening, opened: { ...opening.opened, audio }, sound, release }
  }

  const open: LiveOpener['open'] = async (request: LiveOpenRequest, onWait, signal) => {
    const { camera: deviceId, profile, accept } = request
    const slots = await sources.slots(deviceId)
    if (signal.aborted) return NO_SOURCE
    const liveIntent = request.start.intent === 'play'
    const asked = { deviceId, accept, slots, onWait, signal }
    if (profile !== 'auto') {
      const slot = resolveTierSlot(slots, deviceId, profile)
      if (slot === null) return NO_SOURCE
      const opening = await openSlot({ ...asked, slot, auto: false }, liveIntent)
      return withSound(request, slots, opening, signal)
    }
    const ladder = qualityLadder(slots, deviceId)
    if (ladder === null) return NO_SOURCE
    const opening = await openSlot({ ...asked, slot: lowestOf(ladder), auto: true }, liveIntent)
    if (!opening.ok) return opening
    const auto = stepsOf(request, ladder, opening.opened)
    return withSound(request, slots, { ...opening, auto }, signal)
  }
  /**
   * The same camera without pictures (D1335): it is admitted as a view is, and only its sound is
   * asked for. `auto` takes the smallest stream; there is no quality to step between.
   */
  const openSoundOnly = async (
    request: LiveOpenRequest,
    onWait: (wait: OpeningWait) => void,
    signal: AbortSignal,
  ): Promise<SoundOnlyOpening> => {
    const { camera: deviceId, profile, audio: wanted } = request
    const noSource = refused({ reason: 'source-unavailable', fallback: true })
    const slots = await sources.slots(deviceId)
    if (signal.aborted) return noSource
    const ladder = profile === 'auto' ? qualityLadder(slots, deviceId) : null
    const slot =
      profile === 'auto' ? ladder && lowestOf(ladder) : resolveTierSlot(slots, deviceId, profile)
    if (slot === null) return noSource
    const { camStreamId } = slot
    const liveIntent = request.start.intent === 'play'
    const onWaking = (): void => onWait('waking')
    const admission = await sources.admit({ deviceId, camStreamId, liveIntent, onWaking })
    if (signal.aborted) return noSource
    if (!admission.admit) return refusalOf(admission)
    const letGo = (): void => holder.letGoLater(deviceId, camStreamId)
    const broker = await sources.broker(deviceId, camStreamId)
    const camStreamIds = streamsFrom(slots, ({ sourceCamStreamId }) => {
      return sourceCamStreamId === camStreamId
    })
    if (broker === null || camStreamIds === null || signal.aborted) {
      letGo()
      return noSource
    }
    const asked = { deviceId, camStreamIds, wanted }
    const { audio, sound } = await openSoundAlone(sources.sounds, asked, letGo, logger, signal)
    const opened = {
      profiles: [...profilesOf(slots)],
      served: null,
      codecPath: 'as-is' as const,
      reduced: null,
      ...{ audio, talk: false, recorded: false },
    }
    return { ok: true, opened, sound, release: () => sound.release() }
  }
  return { open, openSoundOnly }
}
