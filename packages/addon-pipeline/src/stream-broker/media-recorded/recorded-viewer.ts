import type { CamProfile, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { RecordedPlayer, RecordedPlayInput, RecordedViewer } from '../media-session/index.js'
import { LineBudget } from '../media-session/line-budget.js'
import { systemClock } from '../media-session/session-clock.js'
import type { MediaLiveSources } from '../media-socket/live-sources.js'
import { createRecordedReading, type RecordedAccess } from '../recorded/recorded-reading.js'
import type { MemoryWindow, MemoryWindows } from './memory-windows.js'
import { type ReadLane, ReadTurns } from './read-turns.js'
import { TimelinePlayer } from './recorded-player.js'

export interface RecordedViewerDeps {
  readonly access: RecordedAccess
  /** Only the list of qualities: it opens nothing. */
  readonly sources: Pick<MediaLiveSources, 'slots'>
  /** Shared by every connection of the hub. */
  readonly windows: MemoryWindows
  readonly ffmpegPath: () => string | null
  readonly logger: IScopedLogger
  /** On the lines of the reader: which connection it reads for. */
  readonly connectionId: string
}

interface Held {
  readonly lane: ReadLane
  readonly window: MemoryWindow
}

/** What one connection reads of the recordings (planning#1368): one read at a time, one full window. */
export class ConnectionRecordings implements RecordedViewer {
  private readonly turns = new ReadTurns()
  private readonly held = new Set<Held>()
  /** The reader is talkative during a drag, and must not use up the lines of the session. */
  private readonly readerLog: LineBudget
  private noFfmpegSaid = false

  constructor(private readonly deps: RecordedViewerDeps) {
    this.readerLog = new LineBudget(deps.logger, systemClock)
  }

  async profiles(deviceId: number): Promise<readonly CamProfile[]> {
    try {
      const slots = await this.deps.sources.slots(deviceId)
      return slots
        .filter(({ sourceCamStreamId }) => sourceCamStreamId !== null)
        .map(({ profile }) => profile)
    } catch (err) {
      this.deps.logger.warn('media stream: the qualities of the camera are not known', {
        tags: { deviceId },
        meta: { connectionId: this.deps.connectionId, error: errMsg(err) },
      })
      return []
    }
  }

  play(input: RecordedPlayInput): RecordedPlayer {
    const { deviceId, stream } = input
    const { access, windows, ffmpegPath, connectionId } = this.deps
    const { turns, readerLog } = this
    const hasFull = [...this.held].some(({ window }) => window.isFull)
    const held: Held = { lane: turns.lane(), window: windows.take(!hasFull) }
    this.held.add(held)
    const { lane } = held
    const { readGop } = access
    const meta = { connectionId, stream }
    // What the page is told is only that it failed.
    const failed = (profile: string, err: unknown): never => {
      if (this.held.has(held)) {
        readerLog.warn('media stream: a recording could not be read', {
          tags: { deviceId },
          meta: { ...meta, profile, error: errMsg(err) },
        })
      }
      throw err
    }
    const inTurn: RecordedAccess = {
      locate: access.locate,
      readBytes: (args) =>
        lane.run(() => access.readBytes(args)).catch((err: unknown) => failed(args.profile, err)),
      ...(readGop === undefined
        ? {}
        : {
            readGop: (args) =>
              lane.run(() => readGop(args)).catch((err: unknown) => failed(args.profile, err)),
          }),
    }
    const release = (): void => {
      lane.close()
      held.window.release()
      this.held.delete(held)
    }
    return new TimelinePlayer(input, {
      locate: inTurn.locate,
      readBytes: inTurn.readBytes,
      reading: createRecordedReading({
        ...{ deviceId, access: inTurn, ffmpegPath, logger: readerLog, meta },
        onNoFfmpeg: () => this.noFfmpeg(deviceId),
      }),
      lane,
      window: held.window,
      release,
      isFast: () => turns.isFast,
      onLog: (message, data) =>
        readerLog.info(message, { tags: { deviceId }, meta: { ...meta, ...data } }),
    })
  }

  close(): void {
    for (const { lane, window } of this.held) {
      lane.close()
      window.release()
    }
    this.held.clear()
  }

  private noFfmpeg(deviceId: number): void {
    if (this.noFfmpegSaid) return
    this.noFfmpegSaid = true
    this.deps.logger.warn('media stream: a recording needs ffmpeg to be read, and there is none', {
      tags: { deviceId },
      meta: { connectionId: this.deps.connectionId },
    })
  }
}
