export interface OnvifProviderConfig {
  readonly id: string
  readonly name: string
  /** Manually added cameras (in addition to discovered) */
  readonly cameras?: readonly OnvifCameraConfig[]
}

export interface OnvifCameraConfig {
  readonly id: string
  readonly name: string
  readonly host: string // IP or hostname
  readonly port?: number // default: 80
  readonly username?: string
  readonly password?: string
  /** Override RTSP URL (skip ONVIF stream URI query) */
  readonly rtspUrl?: string
}

export interface DiscoveredOnvifCamera {
  readonly host: string
  readonly port: number
  readonly name?: string
  readonly manufacturer?: string
  readonly model?: string
  readonly firmwareVersion?: string
  readonly hardwareId?: string
  /** The MAC the WS-Discovery answer carries, when it carries one. */
  readonly mac?: string
  readonly scopes?: readonly string[]
}
