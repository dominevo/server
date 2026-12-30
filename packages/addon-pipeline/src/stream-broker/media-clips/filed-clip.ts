import { CLIP_BROKER_PACED_RATES, type MediaAccept } from '@dominevo/types'
import { ReadTurns } from '../media-recorded/read-turns.js'
import { TimelinePlayer } from '../media-recorded/recorded-player.js'
import type { ClipInfo, RecordedCommand } from '../media-session/index.js'
import type { ClipFileSource } from '../recorded/clip-file-source.js'
import { createRecordedReading } from '../recorded/recorded-reading.js'
import { ScrubFragmentCache } from '../recorded/scrub-fragment-cache.js'
import { soundOfFragment } from '../recorded/segment-sound.js'
import type { ClipWay, ClipWayDeps } from './clip-way.js'

export interface FiledClipDeps extends ClipWayDeps {
  /** Read whole already. */
  readonly source: ClipFileSource
  readonly bytes: Uint8Array
  readonly durationMs: number
}

/**
 * A clip that its provider gives as one file (planning#1368): the timeline of the recordings over that
 * file, as in the WebRTC view (D575). All of it is here, so it goes anywhere; a position behind the end is
 * its last picture.
 */
export class FiledClip implements ClipWay {
  private readonly player: TimelinePlayer
  private readonly info: ClipInfo

  constructor(private readonly deps: FiledClipDeps) {
    const { input, source, bytes, durationMs, sound, readerLog, connectionId } = deps
    const { deviceId, stream, events } = input
    const { ffmpegPath } = sound
    const found = soundOfFragment(bytes)
    const audio = found === 'aac' || (found === 'opus' && ffmpegPath() !== null)
    const why = found === 'no-track' || found === 'unsupported-codec' ? found : 'failed'
    this.info = {
      durationMs: Math.max(1, Math.round(durationMs)),
      audio,
      audioReason: audio ? null : why,
      incomplete: null,
      ...{ seekBack: true, drag: true, rates: CLIP_BROKER_PACED_RATES },
    }
    const lane = new ReadTurns().lane()
    const access = { locate: source.locate, readBytes: source.readBytes }
    const meta = { connectionId, stream }
    // The file is held once, and what it was taken apart into once more.
    const cache = new ScrubFragmentCache(0, 0, 1)
    this.player = new TimelinePlayer(
      {
        ...input,
        // One file: there is no better quality to go to.
        profile: 'low',
        events: {
          ...events,
          // Which copy of the clip a file is, nobody says.
          served: (picture) => events.served({ ...picture, served: null, codecPath: 'as-is' }),
        },
      },
      {
        noun: 'clip',
        locate: access.locate,
        readBytes: (args) => lane.run(() => access.readBytes(args)),
        reading: createRecordedReading({
          ...{ deviceId, access, ffmpegPath, logger: readerLog, meta },
          onNoFfmpeg: () =>
            readerLog.warn('media stream: a clip needs ffmpeg to be read, and there is none', {
              tags: { deviceId },
              meta,
            }),
        }),
        lane,
        cache: () => cache,
        forget: () => {},
        sound,
        hasSound: () => audio,
        release: () => lane.close(),
        isFast: () => true,
        onLog: (message, data) =>
          readerLog.info(message, { tags: { deviceId }, meta: { ...meta, ...data } }),
      },
    )
  }

  get hasSound(): boolean {
    return this.info.audio
  }

  open(atMs: number, cmd?: number): void {
    this.deps.input.events.info(this.info)
    if (cmd === undefined) this.player.open(atMs)
    else this.command({ t: 'seek', stream: this.deps.input.stream, atMs, cmd })
  }

  /** What the timeline does not do it refuses by itself, with the number. */
  cannot(): string | null {
    return null
  }

  command(command: RecordedCommand): void {
    this.player.command(command)
  }

  answered(accept: MediaAccept): void {
    this.player.answered(accept)
  }

  setSound(on: boolean): void {
    this.player.setSound(on)
  }

  settled(seq: number): void {
    this.player.settled(seq)
  }

  stop(): void {
    this.player.stop()
  }

  close(): Readonly<Record<string, unknown>> {
    const { recorded } = this.player.close()
    return { clip: { way: 'file', durationMs: this.info.durationMs, read: recorded } }
  }
}
