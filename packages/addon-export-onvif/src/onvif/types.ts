/** Shared shapes of the ONVIF device one exposed camera presents to an NVR. */
import type { IScopedLogger } from '@dominevo/types'

export interface OnvifStream {
  /** Profile token: `profile_<index>`. */
  readonly name: string
  /** The RTSP URL the NVR is handed — always the addon's own RTSP front. */
  readonly rtspUrl: string
  readonly width: number
  readonly height: number
  readonly videoCodec: 'H264' | 'H265'
  readonly fps: number
}

export interface OnvifCapabilities {
  readonly hasPtz: boolean
  /** A talk-capable `intercom` provider exists: the backchannel is advertised. */
  readonly hasBackchannel: boolean
  readonly hasAudio: boolean
  readonly hasMotion: boolean
  readonly hasObjectDetection: boolean
}

export interface OnvifServiceConfig {
  readonly deviceId: number
  readonly deviceName: string
  readonly uuid: string
  readonly serial: string
  readonly mac: string
  readonly manufacturer: string
  readonly model: string
  readonly firmwareVersion: string
  /** The IP the NVR reaches this device on (put into every XAddr). */
  readonly advertiseHost: string
  /** Port put into every XAddr when it differs from the bound one (macvlan proxy); absent = the bound port. */
  readonly advertisePort?: number
  /** Port to listen on; 0 = ephemeral (specs). */
  readonly port: number
  /** Address to bind; absent = every interface. */
  readonly bindHost?: string
  readonly username: string
  readonly password: string
  readonly streams: readonly OnvifStream[]
  readonly capabilities: OnvifCapabilities
}

export interface PtzMove {
  readonly pan: number
  readonly tilt: number
  readonly zoom: number
}

export interface PtzPreset {
  readonly token: string
  readonly name: string
}

export interface PtzActions {
  continuousMove(move: PtzMove): Promise<void>
  stop(): Promise<void>
  /** A relative step; the `ptz` capability has no absolute move, so AbsoluteMove is not offered. */
  relativeMove(move: PtzMove): Promise<void>
  goHome(): Promise<void>
  presets(): Promise<readonly PtzPreset[]>
  gotoPreset(token: string): Promise<void>
  /** Save the current position under `token`; returns the token it was saved as. */
  savePreset(token: string, name: string): Promise<string>
  removePreset(token: string): Promise<void>
}

export interface OnvifDeps {
  readonly getSnapshot: () => Promise<Buffer>
  /** Absent when the camera has no `ptz` provider. */
  readonly ptz: PtzActions | null
  readonly logger: IScopedLogger
}

export type OnvifEventKind = 'motion' | 'object' | 'sound'

export interface OnvifEvent {
  readonly kind: OnvifEventKind
  readonly at: Date
  /** Motion and sound: whether it is on. Object: always true. */
  readonly active: boolean
  /** Object label (`person`, `vehicle`...) for an object event. */
  readonly label?: string
}

export interface OnvifServerHandle {
  /** The port actually bound. */
  readonly port: number
  emit(event: OnvifEvent): void
  close(): Promise<void>
}
