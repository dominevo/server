/**
 * Everything one exposed camera needs from the rest of Dominevo, named as one interface
 * (`CameraGateway`) so the logic over it is testable without a hub. The real gateway is built
 * over `ctx.api` and the event bus; nothing here talks to another addon any other way.
 *
 * What a camera offers decides what its ONVIF device advertises: no `ptz` provider means no PTZ
 * service, no `intercom` provider means no audio backchannel.
 */
import { type AddonApi, EventCategory, type IEventBus, type IScopedLogger } from '@dominevo/types'
import type { OnvifCapabilities, OnvifEvent, PtzMove } from './onvif/types.js'
import { describeHasAudio } from './rtsp/describe-probe.js'

export type ProfileName = 'high' | 'mid' | 'low'

export interface BrokerProfile {
  readonly profile: ProfileName
  /** The broker restream the RTSP front relays. */
  readonly url: string
  readonly width: number
  readonly height: number
  readonly videoCodec: 'H264' | 'H265'
  /** The restream carries an audio track (found by asking it). */
  readonly hasAudio?: boolean
}

export type TalkCodec = 'g711ulaw' | 'g711alaw'

/** The PTZ operations the `ptz` capability has, beyond a continuous move and stop. */
export interface PtzGateway {
  ptzRelative(deviceId: number, move: PtzMove): Promise<void>
  ptzHome(deviceId: number): Promise<void>
  ptzPresets(deviceId: number): Promise<readonly { id: string; name: string }[]>
  ptzGoto(deviceId: number, presetId: string): Promise<void>
  ptzSave(deviceId: number, presetId: string, name: string): Promise<void>
  ptzRemove(deviceId: number, presetId: string): Promise<void>
}

export interface CameraGateway extends PtzGateway {
  /** The camera's enabled profile restreams, high to low. */
  profiles(deviceId: number): Promise<readonly BrokerProfile[]>
  /** Names of the capabilities bound to the device. */
  capNames(deviceId: number): Promise<ReadonlySet<string>>
  snapshot(deviceId: number): Promise<Buffer | null>
  ptzMove(deviceId: number, move: PtzMove): Promise<void>
  ptzStop(deviceId: number): Promise<void>
  /** Answers the talk session; refused while somebody else talks through the camera. */
  talkStart(deviceId: number): Promise<string>
  talkPush(
    deviceId: number,
    sessionId: string,
    audio: Buffer,
    codec: TalkCodec,
    sequenceNumber: number,
  ): Promise<boolean>
  talkEnd(deviceId: number, sessionId: string): Promise<void>
  /** The hub's internal address, host only; null when none qualifies. */
  hubHost(): Promise<string | null>
  /** Motion and object events of one device as ONVIF events; returns the unsubscribe. */
  watchEvents(deviceId: number, emit: (event: OnvifEvent) => void): () => void
}

export interface CameraFacts {
  readonly profiles: readonly BrokerProfile[]
  readonly capabilities: OnvifCapabilities
}

const PROFILE_ORDER: readonly ProfileName[] = ['high', 'mid', 'low']

/** What the camera has to offer right now. `hasPtz` / `hasBackchannel` follow the bound providers. */
export async function loadCameraFacts(
  gateway: CameraGateway,
  deviceId: number,
): Promise<CameraFacts> {
  const [profiles, caps] = await Promise.all([
    gateway.profiles(deviceId),
    gateway.capNames(deviceId),
  ])
  const ordered = PROFILE_ORDER.flatMap((name) => profiles.filter((p) => p.profile === name))
  return {
    profiles: ordered,
    capabilities: {
      hasPtz: caps.has('ptz'),
      hasBackchannel: caps.has('intercom'),
      hasAudio: ordered[0]?.hasAudio === true,
      hasMotion: true,
      hasObjectDetection: true,
    },
  }
}

function codecOf(codec: string | undefined): 'H264' | 'H265' {
  const lower = (codec ?? '').toLowerCase()
  return lower === 'h265' || lower === 'hevc' ? 'H265' : 'H264'
}

export interface ApiCameraGatewayDeps {
  readonly api: AddonApi
  readonly eventBus: IEventBus
  readonly logger: IScopedLogger
}

/** A sound event on the rising and the falling edge of sound, not on every analysed window. */
export function soundEmitter(emit: (event: OnvifEvent) => void): (heard: boolean) => void {
  let sounding = false
  return (heard) => {
    if (heard === sounding) return
    sounding = heard
    emit({ kind: 'sound', at: new Date(), active: heard })
  }
}

const DEFAULT_WIDTH = 1920
const DEFAULT_HEIGHT = 1080

export function createApiCameraGateway(deps: ApiCameraGatewayDeps): CameraGateway {
  const { api, eventBus, logger } = deps
  return {
    profiles: async (deviceId) => {
      const entries = await api.cameraStreams.getProfileRtspEntries.query({ deviceId })
      return Promise.all(
        entries
          .filter((e) => e.enabled)
          .map(async (e) => ({
            profile: e.profile,
            url: e.url,
            width: e.resolution?.width ?? DEFAULT_WIDTH,
            height: e.resolution?.height ?? DEFAULT_HEIGHT,
            videoCodec: codecOf(e.codec),
            hasAudio: await describeHasAudio(e.url),
          })),
      )
    },
    capNames: async (deviceId) => {
      const bindings = await api.deviceManager.getBindings.query({ deviceId })
      return new Set(bindings.entries.map((entry) => entry.capName))
    },
    snapshot: async (deviceId) => {
      const image = await api.snapshot.getSnapshot.query({ deviceId })
      return image === null ? null : Buffer.from(image.base64, 'base64')
    },
    ptzMove: async (deviceId, move) => {
      await api.ptz.continuousMove.mutate({ deviceId, ...move })
    },
    ptzStop: async (deviceId) => {
      await api.ptz.stop.mutate({ deviceId })
    },
    ptzRelative: async (deviceId, move) => {
      await api.ptz.move.mutate({ deviceId, ...move })
    },
    ptzHome: async (deviceId) => {
      await api.ptz.goHome.mutate({ deviceId })
    },
    ptzPresets: async (deviceId) => {
      const presets = await api.ptz.getPresets.query({ deviceId })
      return presets.map((p) => ({ id: p.id, name: p.name }))
    },
    ptzGoto: async (deviceId, presetId) => {
      await api.ptz.goToPreset.mutate({ deviceId, presetId })
    },
    ptzSave: async (deviceId, presetId, name) => {
      await api.ptz.savePreset.mutate({ deviceId, presetId, name })
    },
    ptzRemove: async (deviceId, presetId) => {
      await api.ptz.deletePreset.mutate({ deviceId, presetId })
    },
    talkStart: async (deviceId) => {
      return (await api.intercom.startTalkSession.mutate({ deviceId })).sessionId
    },
    talkPush: async (deviceId, sessionId, audio, codec, sequenceNumber) => {
      const result = await api.intercom.pushTalkAudio.mutate({
        deviceId,
        sessionId,
        audioBase64: audio.toString('base64'),
        codec,
        sequenceNumber,
      })
      return result.accepted
    },
    talkEnd: async (deviceId, sessionId) => {
      await api.intercom.endTalkSession.mutate({ deviceId, sessionId })
    },
    hubHost: async () => {
      const book = await api.localNetwork.getAddresses.query()
      const resolved = book.roles.internal.resolved
      if (resolved === null) return null
      try {
        return new URL(resolved).hostname
      } catch (err) {
        logger.warn('hub internal address is not a URL', {
          meta: { resolved, error: err instanceof Error ? err.message : String(err) },
        })
        return null
      }
    },
    watchEvents: (deviceId, emit) => {
      const offMotion = eventBus.subscribe(
        { category: EventCategory.MotionOnMotionChanged },
        (event) => {
          if (event.data.deviceId !== deviceId) return
          emit({ kind: 'motion', at: new Date(), active: event.data.detected === true })
        },
      )
      const offObject = eventBus.subscribe({ category: EventCategory.SessionTrackNew }, (event) => {
        if (event.data.deviceId !== deviceId) return
        emit({ kind: 'object', at: new Date(), active: true, label: event.data.label ?? 'unknown' })
      })
      const heard = soundEmitter(emit)
      const offSound = eventBus.subscribe(
        { category: EventCategory.PipelineAudioInferenceResult },
        (event) => {
          if (event.data.deviceId !== deviceId) return
          heard(event.data.frame.detections.length > 0)
        },
      )
      return () => {
        offMotion()
        offObject()
        offSound()
      }
    },
  }
}
