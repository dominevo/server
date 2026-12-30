import type { CamProfile, MediaAccept } from '@dominevo/types'
import type { SoundReaderDeps } from '../media-recorded/sound-reader.js'
import type { ClipPlayInput, RecordedCommand } from '../media-session/index.js'
import type { SessionLog } from '../media-session/line-budget.js'

/** How a clip is played once it is known where its bytes come from. */
export interface ClipWay {
  /** @param cmd the number of the command that chose this position, if one did. */
  open(atMs: number, cmd?: number): void
  /** `null`: it can be done. */
  cannot(command: RecordedCommand): string | null
  command(command: RecordedCommand): void
  answered(accept: MediaAccept): void
  setSound(on: boolean): void
  settled(seq: number): void
  readonly hasSound: boolean
  stop(): void
  close(): Readonly<Record<string, unknown>>
}

/** What both ways are made from. */
export interface ClipWayDeps {
  readonly input: ClipPlayInput
  readonly profile: CamProfile | null
  readonly sound: Pick<SoundReaderDeps, 'logger' | 'spawn' | 'ffmpegPath'>
  /** The lines of the readers, within their own budget. */
  readonly readerLog: SessionLog
  readonly connectionId: string
}

export const isProfile = (word: string | undefined): word is CamProfile =>
  word === 'high' || word === 'mid' || word === 'low'
