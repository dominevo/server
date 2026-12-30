import type { HubMessage, PageMessage } from '@dominevo/types'
import { vi } from 'vitest'
import {
  fakeSources,
  FakeBroker,
  h264,
} from '../../../media-socket/__tests__/fixtures/fake-sources.js'
import {
  type CarrierName,
  HOME,
  openLive,
  SessionRig,
} from '../../../media-session/__tests__/fixtures/session-rig.js'
import type { PathShape } from '../../../media-session/__tests__/fixtures/carrier-models.js'
import type { ReceivedMedia } from '../../../media-session/__tests__/fixtures/page-model.js'
import type { AudioChildSpawn } from '../../../aac/aac-encoder-child.js'
import type { LiveOpener, StreamGate } from '../../../media-session/index.js'
import type { TalkDesk } from '../../../media-session/stream-talks.js'
import { ConnectionRecordings, MemoryWindows } from '../../index.js'
import { RecordingsModel, demuxFrom, type Footage, T0 } from './recordings-model.js'

export type RunSaid = Extract<HubMessage, { t: 'run' }>
type Open = Extract<PageMessage, { t: 'open' }>

export const CAMERA = 101

export interface RecordedRigOptions {
  readonly carrier?: CarrierName
  readonly path?: PathShape
  readonly gate?: StreamGate
  readonly talk?: TalkDesk
  readonly windows?: MemoryWindows
  /** Who watches. Absent: somebody else for each rig. */
  readonly person?: string
  readonly opener?: LiveOpener
  /** The encoder of the sound, and an ffmpeg to be it. Absent: there is no ffmpeg. */
  readonly spawn?: AudioChildSpawn
}

/** An hour of `high` and `low`. */
export const HOUR: readonly Footage[] = ['high', 'low'].map((profile) => ({
  profile,
  from: T0,
  to: T0 + 3_600_000,
}))

let rigs = 0

export const fakeAllTime = (): void => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  })
}

/**
 * A page, a session and the real recordings of a connection over a recorder that is made up. The
 * timers of the reader and the clock of the session move together.
 */
export class RecordedRig extends SessionRig {
  readonly windows: MemoryWindows
  readonly recorder: RecordingsModel
  readonly sources: ReturnType<typeof fakeSources>

  constructor(footage: readonly Footage[] = HOUR, options: RecordedRigOptions = {}) {
    const recorder = new RecordingsModel(footage)
    demuxFrom(recorder)
    const windows = options.windows ?? new MemoryWindows()
    const broker = new FakeBroker(h264('42c01e'))
    const sources = fakeSources({ high: broker, low: broker })
    const { spawn } = options
    rigs += 1
    const connectionId = `c-${String(rigs)}`
    const person = options.person ?? `p-${String(rigs)}`
    super(options.carrier ?? 'web-socket', options.path ?? HOME, {
      ...(options.gate === undefined ? {} : { gate: options.gate }),
      ...(options.opener === undefined ? {} : { opener: options.opener }),
      ...(options.talk === undefined ? {} : { talk: options.talk }),
      recorded: (logger) =>
        new ConnectionRecordings({
          ...{ access: recorder.access, sources, windows, logger },
          ffmpegPath: () => (spawn === undefined ? null : 'ffmpeg'),
          ...(spawn === undefined ? {} : { spawn }),
          connectionId,
          person,
        }),
    })
    this.recorder = recorder
    this.windows = windows
    this.sources = sources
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

  /** Opens a stream that starts in a recording. */
  openAt(atMs: number, over: Partial<Open> = {}, stream = 1): void {
    this.ask({ ...openLive(stream, CAMERA), start: { kind: 'recorded', atMs }, ...over })
  }

  runs(stream = 1): readonly RunSaid[] {
    return this.said('run').filter((run) => run.stream === stream)
  }

  /** The moment a received picture was recorded, by the rule of the wire. */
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
      .filter(({ header }) => !header.flags.burst)
      .map((unit) => this.momentOf(unit))
  }
}
