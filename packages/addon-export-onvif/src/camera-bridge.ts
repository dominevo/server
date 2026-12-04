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

export type ProfileName = 'high' | 'mid' | 'low'

export interface BrokerProfile {
  readonly profile: ProfileName
  /** The broker restream the RTSP front relays. */
  readonly url: string
  readonly width: number
  readonly height: number
  readonly videoCodec: 'H264' | 'H265'
}

export type TalkCodec = 'g711ulaw' | 'g711alaw'

export interface CameraGateway {
  /** The camera's enabled profile restreams, high to low. */
  profiles(deviceId: number): Promise<readonly BrokerProfile[]>
  /** Names of the capabilities bound to the device. */
  capNames(deviceId: number): Promise<ReadonlySet<string>>
  snapshot(deviceId: number): Promise<Buffer | null>
  ptzMove(deviceId: number, move: PtzMove): Promise<void>
  ptzStop(deviceId: number): Promise<void>
  talkStart(deviceId: number): Promise<void>
  talkPush(
    deviceId: number,
    audio: Buffer,
    codec: TalkCodec,
    sequenceNumber: number,
  ): Promise<boolean>
  talkEnd(deviceId: number): Promise<void>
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
      hasAudio: false,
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

const DEFAULT_WIDTH = 1920
const DEFAULT_HEIGHT = 1080

export function createApiCameraGateway(deps: ApiCameraGatewayDeps): CameraGateway {
  const { api, eventBus, logger } = deps
  return {
    profiles: async (deviceId) => {
      const entries = await api.cameraStreams.getProfileRtspEntries.query({ deviceId })
      return entries
        .filter((e) => e.enabled)
        .map((e) => ({
          profile: e.profile,
          url: e.url,
          width: e.resolution?.width ?? DEFAULT_WIDTH,
          height: e.resolution?.height ?? DEFAULT_HEIGHT,
          videoCodec: codecOf(e.codec),
        }))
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
    talkStart: async (deviceId) => {
      await api.intercom.startTalkSession.mutate({ deviceId })
    },
    talkPush: async (deviceId, audio, codec, sequenceNumber) => {
      const result = await api.intercom.pushTalkAudio.mutate({
        deviceId,
        audioBase64: audio.toString('base64'),
        codec,
        sequenceNumber,
      })
      return result.accepted
    },
    talkEnd: async (deviceId) => {
      await api.intercom.endTalkSession.mutate({ deviceId })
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
      return () => {
        offMotion()
        offObject()
      }
    },
  }
}
