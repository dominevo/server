import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { childOf, childText, escapeXml, parseXml } from '../../net/xml.js'

export const VIDEO_SINK =
  'http-get:*:video/mp4:DLNA.ORG_PN=AVC_MP4_HP_HD_AAC;DLNA.ORG_OP=01,http-get:*:audio/mpeg:*'

export interface FakeOptions {
  udn?: string
  name?: string
  /** `null`: the action is refused. */
  sink?: string | null
  /** Added to every answer. */
  delayMs?: number
  /** Every control answer is not XML that ends. */
  malformed?: boolean
  noSeek?: boolean
  /** Refusals of Play before it is taken, as a renderer that is still opening the file. */
  playRefusals?: number
  seekRefusals?: number
  /** The renderer never says which address it plays. */
  silentAddress?: boolean
  /** Takes the film and never plays it. */
  neverPlays?: boolean
  volumeMax?: number
  description?: (base: string) => string
  /** Answers the description request itself. */
  onDescription?: (req: IncomingMessage, res: ServerResponse) => void
}

type FakeState = 'NO_MEDIA_PRESENT' | 'STOPPED' | 'PLAYING' | 'PAUSED_PLAYBACK' | 'TRANSITIONING'

const clock = (ms: number): string => {
  const s = Math.floor(ms / 1000)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}

/** A renderer over real HTTP: description, service description and the three control services. */
export class FakeRenderer {
  readonly actions: string[] = []
  readonly requests: string[] = []
  readonly headers: string[] = []
  state: FakeState = 'NO_MEDIA_PRESENT'
  failed = false
  uri = ''
  metadata = ''
  positionMs = 0
  durationMs = 7_200_000
  volume = 20
  muted = false
  options: FakeOptions
  private server: Server | null = null
  private port = 0

  constructor(options: FakeOptions = {}) {
    this.options = options
  }

  get udn(): string {
    return this.options.udn ?? 'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb'
  }
  get base(): string {
    return `http://127.0.0.1:${this.port}`
  }
  get location(): string {
    return `${this.base}/desc.xml`
  }
  count(action: string): number {
    return this.actions.filter((a) => a === action).length
  }

  /** Start answering; again after `off` it is on another port, as a TV that comes back. */
  async on(port = 0): Promise<this> {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const answer = (): void => this.answer(req, Buffer.concat(chunks).toString('utf8'), res)
        const delay = this.options.delayMs ?? 0
        if (delay > 0) setTimeout(answer, delay)
        else answer()
      })
    })
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    this.port = address.port
    this.server = server
    return this
  }

  async off(): Promise<void> {
    const { server } = this
    this.server = null
    if (server === null) return
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  /** Another sender, or the TV itself, starts something. */
  playsForeign(uri: string): void {
    this.uri = uri
    this.state = 'PLAYING'
    this.positionMs = 1_000
  }
  /** The remote control, or the end of the film: a renderer goes back to zero either way. */
  stops(): void {
    this.state = 'STOPPED'
    this.positionMs = 0
  }

  private answer(req: IncomingMessage, body: string, res: ServerResponse): void {
    const path = req.url ?? ''
    this.requests.push(path)
    if (path === '/desc.xml') {
      if (this.options.onDescription !== undefined) this.options.onDescription(req, res)
      else res.end((this.options.description ?? ((b) => this.description(b)))(this.base))
      return
    }
    if (path === '/rc.xml') {
      res.end(
        `<scpd xmlns="urn:schemas-upnp-org:service-1-0"><serviceStateTable><stateVariable><name>Volume</name><dataType>ui2</dataType><allowedValueRange><minimum>0</minimum><maximum>${this.options.volumeMax ?? 100}</maximum></allowedValueRange></stateVariable></serviceStateTable></scpd>`,
      )
      return
    }
    this.headers.push(String(req.headers['soapaction']))
    const action = /#(\w+)"$/.exec(String(req.headers['soapaction']))?.[1] ?? ''
    this.actions.push(action)
    if (this.options.malformed === true) {
      res.end('<s:Envelope><s:Body><oops')
      return
    }
    const args = childOf(childOf(parseXml(body), 'Body'), action)
    const result = this.run(action, (name) => childText(args, name))
    if (typeof result === 'number') {
      res.statusCode = 500
      res.end(
        `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${result}</errorCode><errorDescription>no ${escapeXml(this.uri)}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`,
      )
      return
    }
    const values = Object.entries(result)
      .map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`)
      .join('')
    res.end(
      `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="x">${values}</u:${action}Response></s:Body></s:Envelope>`,
    )
  }

  private run(action: string, arg: (name: string) => string): Record<string, string> | number {
    const { options } = this
    const named = options.silentAddress === true ? '' : this.uri
    switch (action) {
      case 'GetProtocolInfo':
        return options.sink === null ? 501 : { Source: '', Sink: options.sink ?? VIDEO_SINK }
      case 'SetAVTransportURI':
        if (this.state === 'PLAYING') return 705
        this.uri = arg('CurrentURI')
        this.metadata = arg('CurrentURIMetaData')
        this.state = 'STOPPED'
        this.positionMs = 0
        return {}
      case 'Play':
        if ((options.playRefusals ?? 0) > 0) {
          this.options = { ...options, playRefusals: (options.playRefusals ?? 0) - 1 }
          return 701
        }
        this.state = options.neverPlays === true ? 'STOPPED' : 'PLAYING'
        return {}
      case 'Pause':
        this.state = 'PAUSED_PLAYBACK'
        return {}
      case 'Stop':
        this.stops()
        return {}
      case 'Seek': {
        if (options.noSeek === true) return 401
        if ((options.seekRefusals ?? 0) > 0) {
          this.options = { ...options, seekRefusals: (options.seekRefusals ?? 0) - 1 }
          return 710
        }
        const [h, m, s] = arg('Target').split(':').map(Number)
        this.positionMs = ((h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0)) * 1000
        return {}
      }
      case 'GetTransportInfo':
        return {
          CurrentTransportState: this.state,
          CurrentTransportStatus: this.failed ? 'ERROR_OCCURRED' : 'OK',
          CurrentSpeed: '1',
        }
      case 'GetPositionInfo':
        return {
          Track: '1',
          TrackDuration: clock(this.durationMs),
          TrackURI: named,
          RelTime: clock(this.positionMs),
          AbsTime: 'NOT_IMPLEMENTED',
        }
      case 'GetMediaInfo':
        return { NrTracks: '1', CurrentURI: named }
      case 'GetVolume':
        return { CurrentVolume: String(this.volume) }
      case 'SetVolume':
        this.volume = Number(arg('DesiredVolume'))
        return {}
      case 'GetMute':
        return { CurrentMute: this.muted ? '1' : '0' }
      case 'SetMute':
        this.muted = arg('DesiredMute') === '1'
        return {}
      default:
        return 401
    }
  }

  description(base: string, deviceType = 'urn:schemas-upnp-org:device:MediaRenderer:1'): string {
    const service = (name: string, scpd: string): string =>
      `<service><serviceType>urn:schemas-upnp-org:service:${name}:1</serviceType><serviceId>x</serviceId><SCPDURL>${scpd}</SCPDURL><controlURL>/ctl/${name}</controlURL><eventSubURL>/ev</eventSubURL></service>`
    return `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><URLBase>${base}/</URLBase><device><deviceType>${deviceType}</deviceType><friendlyName>${escapeXml(this.options.name ?? 'Living & Dining')}</friendlyName><modelName>TV 1</modelName><UDN>uuid:${this.udn.toUpperCase()}</UDN><serviceList>${service('AVTransport', '/av.xml')}${service('ConnectionManager', '/cm.xml')}${service('RenderingControl', '/rc.xml')}</serviceList></device></root>`
  }
}
