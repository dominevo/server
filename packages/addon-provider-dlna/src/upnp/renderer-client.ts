import { childOf, childText } from '../net/xml.js'
import {
  DESCRIPTION_TIMEOUT_MS,
  describeRenderers,
  fetchDocument,
  type RendererDescription,
} from './description.js'
import { callAction, SOAP_TIMEOUT_MS, type UpnpService } from './soap.js'
import { formatUpnpTime, parseUpnpTime } from './time.js'

/** A renderer may open the address before it answers, so handing one over may take longer. */
const LOAD_TIMEOUT_MS = 15_000

export type TransportState = 'playing' | 'paused' | 'transitioning' | 'idle' | 'other'

export interface TransportInfo {
  readonly state: TransportState
  /** The renderer says the last playback failed. */
  readonly failed: boolean
}

export interface PositionInfo {
  /** The address the renderer says it plays; `null` when it does not say. */
  readonly uri: string | null
  readonly positionMs: number | null
  readonly durationMs: number | null
}

export interface VolumeRange {
  readonly min: number
  readonly max: number
}

export interface VolumeInfo {
  /** 0 to 100, whatever scale the renderer uses. */
  readonly level: number | null
  readonly muted: boolean | null
}

const STATES: ReadonlyMap<string, TransportState> = new Map([
  ['PLAYING', 'playing'],
  ['PAUSED_PLAYBACK', 'paused'],
  ['TRANSITIONING', 'transitioning'],
  ['STOPPED', 'idle'],
  ['NO_MEDIA_PRESENT', 'idle'],
])

const DEFAULT_RANGE: VolumeRange = { min: 0, max: 100 }
const INSTANCE = ['InstanceID', '0'] as const
const MASTER = ['Channel', 'Master'] as const

function addressOf(text: string | undefined): string | null {
  return text === undefined || text === '' || text === 'NOT_IMPLEMENTED' ? null : text
}

async function volumeRange(service: UpnpService | null): Promise<VolumeRange> {
  if (service?.scpdUrl == null) return DEFAULT_RANGE
  try {
    const document = await fetchDocument(service.scpdUrl, DESCRIPTION_TIMEOUT_MS)
    const variable = childOf(document, 'serviceStateTable')?.children.find(
      (c) => childText(c, 'name') === 'Volume',
    )
    const range = childOf(variable, 'allowedValueRange')
    const min = Number.parseInt(childText(range, 'minimum'), 10)
    const max = Number.parseInt(childText(range, 'maximum'), 10)
    return Number.isInteger(min) && Number.isInteger(max) && max > min
      ? { min, max }
      : DEFAULT_RANGE
  } catch {
    // The scale is a detail of a renderer that otherwise works: the common one stands in.
    return DEFAULT_RANGE
  }
}

/** The commands of one renderer, over its own description. Holds no state of what it plays. */
export class RendererClient {
  private constructor(
    private readonly renderer: RendererDescription,
    private readonly range: VolumeRange,
  ) {}

  /** `null` when the address answers, but the renderer `udn` is not the one that lives there. */
  static async connect(location: URL, udn: string): Promise<RendererClient | null> {
    const renderer = (await describeRenderers(location)).find((r) => r.udn === udn)
    return renderer === undefined
      ? null
      : new RendererClient(renderer, await volumeRange(renderer.renderingControl))
  }

  /** The formats a renderer lists, as it lists them; `null` when it has no such service. */
  static async sinkProtocolsOf(
    renderer: RendererDescription,
    timeoutMs: number = SOAP_TIMEOUT_MS,
  ): Promise<string | null> {
    const service = renderer.connectionManager
    if (service === null) return null
    return (await callAction(service, 'GetProtocolInfo', [], timeoutMs)).get('Sink') ?? ''
  }

  sinkProtocols(): Promise<string | null> {
    return RendererClient.sinkProtocolsOf(this.renderer)
  }

  async load(url: string, metadata: string): Promise<void> {
    await callAction(
      this.renderer.avTransport,
      'SetAVTransportURI',
      [INSTANCE, ['CurrentURI', url], ['CurrentURIMetaData', metadata]],
      LOAD_TIMEOUT_MS,
    )
  }

  async play(): Promise<void> {
    await callAction(this.renderer.avTransport, 'Play', [INSTANCE, ['Speed', '1']])
  }

  async pause(): Promise<void> {
    await callAction(this.renderer.avTransport, 'Pause', [INSTANCE])
  }

  async stop(): Promise<void> {
    await callAction(this.renderer.avTransport, 'Stop', [INSTANCE])
  }

  async seek(positionMs: number): Promise<void> {
    await callAction(this.renderer.avTransport, 'Seek', [
      INSTANCE,
      ['Unit', 'REL_TIME'],
      ['Target', formatUpnpTime(positionMs)],
    ])
  }

  async transportInfo(): Promise<TransportInfo> {
    const info = await callAction(this.renderer.avTransport, 'GetTransportInfo', [INSTANCE])
    return {
      state: STATES.get(info.get('CurrentTransportState') ?? '') ?? 'other',
      failed: info.get('CurrentTransportStatus') === 'ERROR_OCCURRED',
    }
  }

  async positionInfo(): Promise<PositionInfo> {
    const info = await callAction(this.renderer.avTransport, 'GetPositionInfo', [INSTANCE])
    const duration = parseUpnpTime(info.get('TrackDuration') ?? '')
    return {
      uri: addressOf(info.get('TrackURI')),
      positionMs:
        parseUpnpTime(info.get('RelTime') ?? '') ?? parseUpnpTime(info.get('AbsTime') ?? ''),
      durationMs: duration === 0 ? null : duration,
    }
  }

  /** The address last handed over, by anybody: for a renderer that does not name the one it plays. */
  async currentUri(): Promise<string | null> {
    const info = await callAction(this.renderer.avTransport, 'GetMediaInfo', [INSTANCE])
    return addressOf(info.get('CurrentURI'))
  }

  async volume(): Promise<VolumeInfo> {
    const service = this.renderer.renderingControl
    if (service === null) return { level: null, muted: null }
    const raw = Number.parseInt(
      (await callAction(service, 'GetVolume', [INSTANCE, MASTER])).get('CurrentVolume') ?? '',
      10,
    )
    const mute = (await callAction(service, 'GetMute', [INSTANCE, MASTER])).get('CurrentMute')
    const { min, max } = this.range
    return {
      level: Number.isInteger(raw)
        ? Math.max(0, Math.min(100, Math.round(((raw - min) / (max - min)) * 100)))
        : null,
      muted: mute === undefined || mute === '' ? null : /^(1|true|yes)$/i.test(mute),
    }
  }

  async setVolume(level: number): Promise<void> {
    const { min, max } = this.range
    await callAction(this.requireRendering('SetVolume'), 'SetVolume', [
      INSTANCE,
      MASTER,
      ['DesiredVolume', String(Math.round(min + (level / 100) * (max - min)))],
    ])
  }

  async setMuted(muted: boolean): Promise<void> {
    await callAction(this.requireRendering('SetMute'), 'SetMute', [
      INSTANCE,
      MASTER,
      ['DesiredMute', muted ? '1' : '0'],
    ])
  }

  private requireRendering(action: string): UpnpService {
    const service = this.renderer.renderingControl
    if (service === null) throw new Error(`the renderer has no volume control (${action})`)
    return service
  }
}
