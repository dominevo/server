import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

/**
 * Everything it says is written out here the way devices write it, and what it is asked is read with
 * plain text matching: none of the addon's own code is used, so a mistake in that code cannot be
 * answered by the same mistake.
 */
const text = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const ENTITIES: Readonly<Record<string, string>> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&amp;': '&',
}
const argument = (body: string, name: string): string =>
  (new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1] ?? '').replace(
    /&(?:lt|gt|quot|apos|amp|#39);/g,
    (entity) => ENTITIES[entity] ?? entity,
  )

type Service = 'AVTransport' | 'ConnectionManager' | 'RenderingControl'

const ok = (service: Service, action: string, values: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\r\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">\r\n<s:Body>\r\n<u:${action}Response xmlns:u="urn:schemas-upnp-org:service:${service}:1">${values}</u:${action}Response>\r\n</s:Body>\r\n</s:Envelope>\r\n`

const fault = (code: number, description: string): string =>
  `<?xml version="1.0" encoding="utf-8"?>\r\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">\r\n<s:Body>\r\n<s:Fault>\r\n<faultcode>s:Client</faultcode>\r\n<faultstring>UPnPError</faultstring>\r\n<detail>\r\n<UPnPError xmlns="urn:schemas-upnp-org:control-1-0">\r\n<errorCode>${code}</errorCode>\r\n<errorDescription>${text(description)}</errorDescription>\r\n</UPnPError>\r\n</detail>\r\n</s:Fault>\r\n</s:Body>\r\n</s:Envelope>\r\n`

/** AVTransport: the command is not possible in the present state (Stop with no media is one). */
const NOT_NOW = 701

/** How long a device says TRANSITIONING before it plays, here. */
const OPENING_MS = 30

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
  /** Takes the seek and stays where it is. */
  ignoresSeek?: boolean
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
  private stateNow: FakeState = 'NO_MEDIA_PRESENT'
  private opensAt = 0
  private place = 0
  private placeAt = 0
  failed = false
  uri = ''
  metadata = ''
  durationMs = 7_200_000
  volume = 20
  muted = false
  options: FakeOptions
  private server: Server | null = null
  private port = 0

  constructor(options: FakeOptions = {}) {
    this.options = options
  }

  /** TRANSITIONING becomes PLAYING by itself, a moment after Play or Seek. */
  get state(): FakeState {
    if (this.stateNow === 'TRANSITIONING' && Date.now() >= this.opensAt) {
      this.stateNow = 'PLAYING'
      this.placeAt = this.opensAt
    }
    return this.stateNow
  }
  set state(next: FakeState) {
    this.place = this.positionMs
    this.placeAt = Date.now()
    this.stateNow = next
  }
  /** Where the film is: it moves on while it plays. */
  get positionMs(): number {
    const played = this.state === 'PLAYING' ? Date.now() - this.placeAt : 0
    return Math.min(this.place + played, this.durationMs)
  }
  set positionMs(next: number) {
    this.place = next
    this.placeAt = Date.now()
  }
  private opens(): void {
    this.state = 'TRANSITIONING'
    this.opensAt = Date.now() + OPENING_MS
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
    const result = this.run(action, (name) => argument(body, name))
    res.setHeader('Content-Type', 'text/xml; charset="utf-8"')
    if (typeof result === 'number') {
      res.statusCode = 500
      // Some devices repeat the address in their error text.
      res.end(fault(result, `no ${this.uri}`))
      return
    }
    res.end(result)
  }

  private run(action: string, arg: (name: string) => string): string | number {
    const { options } = this
    const named = text(options.silentAddress === true ? '' : this.uri)
    const done = ok('AVTransport', action, '')
    switch (action) {
      case 'GetProtocolInfo':
        return options.sink === null
          ? 501
          : ok(
              'ConnectionManager',
              action,
              `<Source></Source><Sink>${text(options.sink ?? VIDEO_SINK)}</Sink>`,
            )
      case 'SetAVTransportURI':
        if (this.state === 'PLAYING') return 705
        this.uri = arg('CurrentURI')
        this.metadata = arg('CurrentURIMetaData')
        this.state = 'STOPPED'
        this.positionMs = 0
        return done
      case 'Play':
        if (this.state === 'NO_MEDIA_PRESENT') return NOT_NOW
        if ((options.playRefusals ?? 0) > 0) {
          this.options = { ...options, playRefusals: (options.playRefusals ?? 0) - 1 }
          return NOT_NOW
        }
        if (options.neverPlays !== true && this.state !== 'PLAYING') this.opens()
        return done
      case 'Pause':
        if (this.state !== 'PLAYING') return NOT_NOW
        this.state = 'PAUSED_PLAYBACK'
        return done
      case 'Stop':
        if (this.state === 'NO_MEDIA_PRESENT') return NOT_NOW
        this.stops()
        return done
      case 'Seek': {
        if (options.noSeek === true) return 401
        if ((options.seekRefusals ?? 0) > 0) {
          this.options = { ...options, seekRefusals: (options.seekRefusals ?? 0) - 1 }
          return 710
        }
        if (options.ignoresSeek === true) return done
        const [h, m, s] = arg('Target').split(':').map(Number)
        const paused = this.state === 'PAUSED_PLAYBACK'
        this.positionMs = ((h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0)) * 1000
        if (!paused) this.opens()
        return done
      }
      case 'GetTransportInfo':
        return ok(
          'AVTransport',
          action,
          `<CurrentTransportState>${this.state}</CurrentTransportState><CurrentTransportStatus>${this.failed ? 'ERROR_OCCURRED' : 'OK'}</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>`,
        )
      case 'GetPositionInfo':
        return ok(
          'AVTransport',
          action,
          `<Track>1</Track><TrackDuration>${clock(this.durationMs)}</TrackDuration><TrackMetaData>NOT_IMPLEMENTED</TrackMetaData><TrackURI>${named}</TrackURI><RelTime>${clock(this.positionMs)}</RelTime><AbsTime>NOT_IMPLEMENTED</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>`,
        )
      case 'GetMediaInfo':
        return ok(
          'AVTransport',
          action,
          `<NrTracks>1</NrTracks><MediaDuration>${clock(this.durationMs)}</MediaDuration><CurrentURI>${named}</CurrentURI><CurrentURIMetaData></CurrentURIMetaData><NextURI>NOT_IMPLEMENTED</NextURI><NextURIMetaData>NOT_IMPLEMENTED</NextURIMetaData><PlayMedium>NETWORK</PlayMedium><RecordMedium>NOT_IMPLEMENTED</RecordMedium><WriteStatus>NOT_IMPLEMENTED</WriteStatus>`,
        )
      case 'GetVolume':
        return ok('RenderingControl', action, `<CurrentVolume>${this.volume}</CurrentVolume>`)
      case 'SetVolume':
        this.volume = Number(arg('DesiredVolume'))
        return ok('RenderingControl', action, '')
      case 'GetMute':
        return ok(
          'RenderingControl',
          action,
          `<CurrentMute>${this.muted ? '1' : '0'}</CurrentMute>`,
        )
      case 'SetMute':
        this.muted = arg('DesiredMute') === '1'
        return ok('RenderingControl', action, '')
      default:
        return 401
    }
  }

  description(base: string, deviceType = 'urn:schemas-upnp-org:device:MediaRenderer:1'): string {
    const service = (name: string, scpd: string): string =>
      `<service><serviceType>urn:schemas-upnp-org:service:${name}:1</serviceType><serviceId>x</serviceId><SCPDURL>${scpd}</SCPDURL><controlURL>/ctl/${name}</controlURL><eventSubURL>/ev</eventSubURL></service>`
    return `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><URLBase>${base}/</URLBase><device><deviceType>${deviceType}</deviceType><friendlyName>${text(this.options.name ?? 'Living & Dining')}</friendlyName><modelName>TV 1</modelName><UDN>uuid:${this.udn.toUpperCase()}</UDN><serviceList>${service('AVTransport', '/av.xml')}${service('ConnectionManager', '/cm.xml')}${service('RenderingControl', '/rc.xml')}</serviceList></device></root>`
  }
}
