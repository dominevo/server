import type { CamProfile, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { type AudioChildSpawn, spawnEncoderChild } from '../aac/aac-encoder-child.js'
import type { RecordedPlayer, RecordedPlayInput, RecordedViewer } from '../media-session/index.js'
import { LineBudget } from '../media-session/line-budget.js'
import { systemClock } from '../media-session/session-clock.js'
import type { MediaLiveSources } from '../media-socket/live-sources.js'
import { createRecordedReading, type RecordedAccess } from '../recorded/recorded-reading.js'
import { soundOfFragment } from '../recorded/segment-sound.js'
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
  /** Starts the encoder of the sound. Absent: a child process. */
  readonly spawn?: AudioChildSpawn
  readonly logger: IScopedLogger
  /** On the lines of the reader: which connection it reads for. */
  readonly connectionId: string
  /** Who watches: what they keep in memory is counted over all their connections. */
  readonly person: string
}

interface Held {
  readonly lane: ReadLane
  /** `null` while the stream shows no recording. */
  window: MemoryWindow | null
}

/** What one connection reads of the recordings (planning#1368): one read at a time, one full window. */
export class ConnectionRecordings implements RecordedViewer {
  private readonly turns = new ReadTurns()
  private readonly held = new Set<Held>()
  /** The reader is talkative during a drag, and must not use up the lines of the session. */
  private readonly readerLog: LineBudget
  /** Why a read failed is what somebody looks for, so the reader cannot use up these. */
  private readonly failureLog: LineBudget
  private noFfmpegSaid = false

  constructor(private readonly deps: RecordedViewerDeps) {
    this.readerLog = new LineBudget(deps.logger, systemClock)
    this.failureLog = new LineBudget(deps.logger, systemClock)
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
    const { access, windows, ffmpegPath, connectionId, person, logger } = this.deps
    const { spawn = spawnEncoderChild } = this.deps
    const { turns, readerLog, failureLog } = this
    const held: Held = { lane: turns.lane(), window: null }
    this.held.add(held)
    const { lane } = held
    const { readGop } = access
    const meta = { connectionId, stream }
    // What the page is told is only that it failed.
    const failed = (profile: string, err: unknown): never => {
      if (this.held.has(held)) {
        failureLog.warn('media stream: a recording could not be read', {
          tags: { deviceId },
          meta: { ...meta, profile, error: errMsg(err) },
        })
      }
      throw err
    }
    let sound: ReturnType<typeof soundOfFragment> = null
    /** What the page is told with its first picture. Later the packets say it. */
    const listenTo = (bytes: Uint8Array): void => {
      sound ??= soundOfFragment(bytes)
    }
    const inTurn: RecordedAccess = {
      locate: access.locate,
      readBytes: (args) =>
        lane
          .run(async () => {
            const bytes = await access.readBytes(args)
            listenTo(bytes)
            return bytes
          })
          .catch((err: unknown) => failed(args.profile, err)),
      ...(readGop === undefined
        ? {}
        : {
            readGop: (args) =>
              lane
                .run(async () => {
                  const group = await readGop(args)
                  listenTo(group.data)
                  return group
                })
                .catch((err: unknown) => failed(args.profile, err)),
          }),
    }
    const forget = (): void => {
      held.window?.release()
      held.window = null
    }
    const release = (): void => {
      lane.close()
      forget()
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
      cache: () => {
        held.window ??= windows.take({ person, connection: connectionId })
        return held.window.cache
      },
      forget,
      sound: { logger, spawn, ffmpegPath },
      // Not known is not "none": the page may ask, and is told then.
      hasSound: () =>
        sound === null || sound === 'aac' || (sound === 'opus' && ffmpegPath() !== null),
      release,
      isFast: () => turns.isFast,
      onLog: (message, data) =>
        readerLog.info(message, { tags: { deviceId }, meta: { ...meta, ...data } }),
    })
  }

  close(): void {
    for (const { lane, window } of this.held) {
      lane.close()
      window?.release()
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
