import type { HubMessage, IScopedLogger, MediaValuesReach, PageMessage } from '@dominevo/types'
import { vi } from 'vitest'
import { specLogger } from '../../../__tests__/fixtures/gop-stream.js'
import type { GopAttachHandlers } from '../../../stream-broker/gop-attach/gop-attachment.js'
import { codecStringOf } from '../../codec-string.js'
import type { ClipViewer } from '../../clip-source.js'
import type { LiveOpener, LiveOpening } from '../../live-source.js'
import { MediaSession } from '../../media-session.js'
import { NotRewrittenLog } from '../../not-rewritten-log.js'
import type { RecordedViewer } from '../../recorded-source.js'
import type { TalkDesk } from '../../stream-talks.js'
import type { StreamGate } from '../../stream-gate.js'
import type { StreamValueSources } from '../../stream-values.js'
import {
  DataChannelModel,
  type ModelCarrier,
  type PathShape,
  WebSocketModel,
} from './carrier-models.js'
import { FakeClock } from './fake-clock.js'
import { PageModel } from './page-model.js'
import { PARAMETER_SETS, type SyntheticCamera } from './synthetic-camera.js'
import type { SyntheticSound } from './synthetic-sound.js'

export const CARRIERS = { 'web-socket': WebSocketModel, 'data-channel': DataChannelModel } as const
/** A judge that lets this connection watch everything. */
export const OPEN_GATE: StreamGate = {
  enter: () => ({ ok: true, leave: () => {} }),
  mayPlay: () => true,
}

export type CarrierName = keyof typeof CARRIERS

export const HOME: PathShape = { bitsPerSecond: 100_000_000, roundTripMs: 6 }

type Opened = Extract<LiveOpening, { ok: true }>['opened']
export const OPENED: Opened = {
  profiles: ['high', 'low'],
  served: 'low',
  codecPath: 'as-is',
  reduced: null,
  audio: false,
  talk: false,
  recorded: false,
}

export const openLive = (stream: number, camera: number): Extract<PageMessage, { t: 'open' }> => ({
  t: 'open',
  stream,
  camera,
  start: { kind: 'live', intent: 'play' },
  profile: 'low',
  accept: { yes: [codecStringOf('h264', PARAMETER_SETS[0] ?? Buffer.alloc(0)) ?? ''], no: [] },
  audio: false,
  talk: false,
})

export interface LineOf {
  readonly message: string
  readonly deviceId: unknown
  readonly meta: Readonly<Record<string, unknown>>
}

/** A page and a hub over a modelled carrier, on one clock that a spec moves. */
export class SessionRig {
  readonly clock = new FakeClock()
  readonly carrier: ModelCarrier
  readonly page: PageModel
  readonly session: MediaSession
  readonly logger: ReturnType<typeof specLogger>
  readonly cameras = new Map<number, SyntheticCamera>()
  /** By camera. One that has none is opened without. */
  readonly sounds = new Map<number, SyntheticSound>()
  /** Per opening of a camera: whether its sound was asked for with it. */
  readonly openedWithSound: boolean[] = []

  constructor(
    carrier: CarrierName,
    path: PathShape,
    options: {
      readonly streams?: number
      readonly opener?: LiveOpener
      readonly gate?: StreamGate
      readonly recorded?: (logger: IScopedLogger) => RecordedViewer
      readonly clips?: (logger: IScopedLogger) => ClipViewer
      readonly talk?: TalkDesk
      readonly runs?: boolean
      /** `false`: the page did not introduce itself. */
      readonly hello?: boolean
      /** The values of cameras. Absent: none are placed on a stream. */
      readonly values?: StreamValueSources
      /** The cameras whose values the caller may read. Absent: the hub wrote no stamp of them. */
      readonly valueReach?: MediaValuesReach
    } = {},
  ) {
    this.logger = specLogger()
    this.carrier = new CARRIERS[carrier](this.clock, path)
    // The way up is never the bottleneck: half a round trip.
    this.page = new PageModel(
      () => this.clock.now(),
      (text) => {
        this.clock.after(path.roundTripMs / 2, () => this.session.receiveText(text))
      },
    )
    this.carrier.onArrived = (message) => this.page.receive(message)
    const opener: LiveOpener = options.opener ?? {
      open: (request) => {
        this.openedWithSound.push(request.audio)
        return Promise.resolve(this.openingOf(request.camera, options.runs ?? true))
      },
    }
    this.session = new MediaSession({
      carrier: this.carrier,
      limits: { streams: options.streams ?? 4 },
      gate: options.gate ?? OPEN_GATE,
      live: opener,
      ...(options.recorded === undefined ? {} : { recorded: options.recorded(this.logger) }),
      ...(options.clips === undefined ? {} : { clips: options.clips(this.logger) }),
      ...(options.talk === undefined ? {} : { talk: options.talk }),
      ...(options.values === undefined ? {} : { values: options.values }),
      valueReach: options.valueReach ?? null,
      logger: this.logger,
      notRewritten: new NotRewrittenLog(this.logger),
      clock: this.clock,
    })
    this.carrier.onConfirmed = (total) => this.session.confirmed(total)
    if (options.hello !== false) this.session.receiveText('{"t":"hello","caps":[]}')
  }

  openingOf(camera: number, runs = true): LiveOpening {
    const source = this.cameras.get(camera)
    if (source === undefined)
      return { ok: false, refusal: { reason: 'not-found', fallback: false } }
    const attach = (handlers: GopAttachHandlers) => source.attach(handlers, runs)
    const sound = this.sounds.get(camera)
    const release = (): void => sound?.release()
    if (sound === undefined) return { ok: true, opened: OPENED, attach, release }
    return { ok: true, opened: { ...OPENED, audio: true }, attach, release, sound }
  }

  /** Moves the clock in steps, and lets promises settle in between. */
  async run(ms: number, stepMs = 1): Promise<void> {
    for (let left = ms; left > 0; left -= stepMs) {
      this.clock.advance(Math.min(stepMs, left))
      await Promise.resolve()
      await Promise.resolve()
    }
  }

  /** Opens a stream as a page does, and waits for the hub to have it. */
  async open(
    stream: number,
    camera: number,
    source: SyntheticCamera,
    audio = false,
  ): Promise<void> {
    this.cameras.set(camera, source)
    this.page.say({ ...openLive(stream, camera), audio })
    await this.run(10)
  }

  lines(message: string): readonly LineOf[] {
    return linesOf(this.logger, message)
  }

  /** The carrier breaks at the first message that says this. */
  breakAt(word: HubMessage['t']): void {
    const send = this.carrier.send.bind(this.carrier)
    this.carrier.send = (message) => {
      if (typeof message === 'string' && message.includes(`"t":"${word}"`)) {
        throw new Error('not open')
      }
      send(message)
    }
  }

  said<T extends HubMessage['t']>(t: T): readonly Extract<HubMessage, { t: T }>[] {
    return this.page.said(t)
  }
}

export function linesOf(logger: ReturnType<typeof specLogger>, message: string): readonly LineOf[] {
  return [logger.info, logger.warn].flatMap((level) =>
    vi
      .mocked(level)
      .mock.calls.flatMap(([said, extras]) =>
        said === message
          ? [{ message, deviceId: extras?.tags?.deviceId, meta: extras?.meta ?? {} }]
          : [],
      ),
  )
}
