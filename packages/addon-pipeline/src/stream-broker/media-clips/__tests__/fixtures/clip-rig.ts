import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HubMessage, IScopedLogger, PageMessage } from '@dominevo/types'
import { vi } from 'vitest'
import type { AudioChildSpawn } from '../../../aac/aac-encoder-child.js'
import {
  type CarrierName,
  HOME,
  openLive,
  SessionRig,
} from '../../../media-session/__tests__/fixtures/session-rig.js'
import type { ReceivedMedia } from '../../../media-session/__tests__/fixtures/page-model.js'
import type { RecordedViewer, StreamGate } from '../../../media-session/index.js'
import type { ClipAccess } from '../../../recorded/clip-access.js'
import type {
  ClipIncompleteReport,
  ClipStreamDialAnswer,
  ClipStreamHandlers,
  ClipStreamOpener,
} from '../../../recorded/clip-stream-feeder.js'
import { ClipPlaces, ConnectionClips } from '../../index.js'

const file = (name: string): Uint8Array =>
  readFileSync(join(__dirname, '../../../recorded/__tests__/fixtures', name))

/** H.264 High 1.0: 30 pictures in 2 s, a keyframe at 0 and at 1000 ms, no sound. */
export const PICTURES = file('clip-frag.mp4')
/** The same codec for 4 s, with Opus. */
export const WITH_OPUS = file('clip-frag-opus.mp4')
export const HEVC = file('clip-frag-hevc.mp4')
/** The pictures of {@link PICTURES} with AAC, as one file that is not streamed. */
export const FILE_WITH_AAC = file('clip-file-aac.mp4')

export const CAMERA = 101
export const PROVIDER = 'provider-x'
export const URL_OF_CLIP = 'http://127.0.0.1:1/clip-ticket'
const HIGH_1_0 = 'avc1.64000a'

type Open = Extract<PageMessage, { t: 'open' }>
type Dialed = Extract<ClipStreamDialAnswer, { kind: 'dialed' }>
export type RunSaid = Extract<HubMessage, { t: 'run' }>

/** A provider that is made up, and the bytes a spec lets arrive. */
export class ProviderModel {
  bytes: Uint8Array = PICTURES
  /** Everything arrives at once, and the stream ends with it. */
  arrivesWhole = true
  report: ClipIncompleteReport | null = null
  /** `null`: it answers with the stream. */
  answer: Exclude<ClipStreamDialAnswer, Dialed> | null = null
  dialed: Partial<Dialed> = { served: 'low' }
  /** Holds the answer back until the spec lets it go. */
  gate: Promise<void> = Promise.resolve()
  readonly socket = { pause: vi.fn(), resume: vi.fn(), destroy: vi.fn() }
  readonly opened: string[] = []
  /** The speeds it says; `null`: it does not. */
  rates: readonly number[] | null = null
  /** The camera is busy for the next stream that is opened, and says so with its status. */
  isBusy = false
  /** Streams that were open at the same time as another one: a camera refuses that. */
  overlaps = 0
  private playing = 0
  private startMs = 0
  handlers: ClipStreamHandlers | null = null

  readonly access = {
    dial: vi.fn<ClipAccess['dial']>(async ({ audio, startMs = 0 }) => {
      await this.gate
      if (this.answer !== null) return this.answer
      const url = URL_OF_CLIP
      this.startMs = startMs
      return { kind: 'dialed', url, expiresAtMs: 0, servedAudio: audio, ...this.dialed }
    }),
    readBytes: vi.fn<ClipAccess['readBytes']>(async () => {
      await this.gate
      return this.bytes
    }),
    rates: vi.fn<ClipAccess['rates']>(async () => this.rates),
  }

  readonly open: ClipStreamOpener = async (url, handlers) => {
    this.opened.push(url)
    if (this.isBusy) return { kind: 'refused', status: 503, code: 'replay-busy', detail: 'held' }
    this.handlers = handlers
    if (this.playing > 0) this.overlaps += 1
    this.playing += 1
    // It counts in whole seconds, as a camera does.
    const startsAtMs = Math.floor(this.startMs / 1_000) * 1_000
    if (this.dialed.startsAnywhere === true && startsAtMs > 0) handlers.onStart?.(startsAtMs)
    // As a socket does: the bytes come after the answer.
    if (this.arrivesWhole) {
      queueMicrotask(() =>
        queueMicrotask(() => {
          handlers.onData(this.bytes)
          handlers.onEnd(this.report)
        }),
      )
    }
    let isOpen = true
    const destroy = (): void => {
      if (isOpen) this.playing -= 1
      isOpen = false
      this.socket.destroy()
    }
    return { kind: 'open', connection: { ...this.socket, destroy } }
  }

  arrives(from: number, to = this.bytes.length): void {
    this.handlers?.onData(this.bytes.subarray(from, to))
  }
}

export interface ClipRigOptions {
  readonly gate?: StreamGate
  readonly places?: ClipPlaces
  readonly person?: string
  readonly recorded?: (logger: IScopedLogger) => RecordedViewer
  /** The encoder of the sound, and an ffmpeg to be it. Absent: there is no ffmpeg. */
  readonly spawn?: AudioChildSpawn
  readonly streams?: number
}

let rigs = 0

/** A page, a session and the real clips of a connection over a provider that is made up. */
export class ClipRig extends SessionRig {
  readonly provider: ProviderModel
  readonly places: ClipPlaces

  constructor(carrier: CarrierName = 'web-socket', options: ClipRigOptions = {}) {
    const provider = new ProviderModel()
    const places = options.places ?? new ClipPlaces()
    const { spawn, gate, recorded, streams } = options
    rigs += 1
    const connectionId = `clip-c-${String(rigs)}`
    const person = options.person ?? `clip-p-${String(rigs)}`
    super(carrier, HOME, {
      ...(gate === undefined ? {} : { gate }),
      ...(recorded === undefined ? {} : { recorded }),
      ...(streams === undefined ? {} : { streams }),
      clips: (logger) =>
        new ConnectionClips({
          ...{ access: provider.access, open: provider.open, places, logger, connectionId, person },
          sources: { slots: async () => [] },
          ffmpegPath: () => (spawn === undefined ? null : 'ffmpeg'),
          ...(spawn === undefined ? {} : { spawn }),
        }),
    })
    this.provider = provider
    this.places = places
  }

  override async run(ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= 1) {
      this.clock.advance(1)
      await vi.advanceTimersByTimeAsync(1)
    }
  }

  ask(message: PageMessage): void {
    this.page.say(message)
  }

  openClip(over: Partial<Open> = {}, stream = 1, offsetMs = 0): void {
    this.ask({
      ...openLive(stream, CAMERA),
      start: { kind: 'clip', clipId: 'clip-7', provider: PROVIDER, offsetMs },
      profile: 'auto',
      accept: { yes: [HIGH_1_0], no: [] },
      ...over,
    })
  }

  runs(stream = 1): readonly RunSaid[] {
    return this.said('run').filter((run) => run.stream === stream)
  }

  /** The moment of a received picture in the clip, by the rule of the wire. */
  momentOf({ header }: ReceivedMedia): number | null {
    if (header.kind !== 'video-unit') return null
    const run = this.runs(header.stream).find((said) => said.run === header.run)
    if (run === undefined || run.atMs === null) return null
    return Math.round(run.atMs + (header.timeMs - run.ptsBase) * run.rate)
  }

  /** The moments of the pictures that are shown, the newest last. */
  shown(stream = 1): readonly (number | null)[] {
    return this.page
      .units(stream)
      .filter(({ header }) => header.kind === 'video-unit' && !header.flags.burst)
      .map((unit) => this.momentOf(unit))
  }

  newest(): number {
    return this.shown().at(-1) ?? -1
  }
}
