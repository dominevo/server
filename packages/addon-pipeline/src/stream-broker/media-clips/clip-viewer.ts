import type { CamProfile } from '@dominevo/types'
import { type AudioChildSpawn, spawnEncoderChild } from '../aac/aac-encoder-child.js'
import { type CameraQualitiesDeps, cameraQualities } from '../media-recorded/camera-qualities.js'
import type { ClipPlayer, ClipPlayInput, ClipViewer } from '../media-session/index.js'
import { LineBudget } from '../media-session/line-budget.js'
import { systemClock } from '../media-session/session-clock.js'
import type { ClipAccess } from '../recorded/clip-access.js'
import type { ClipStreamOpener } from '../recorded/clip-stream-feeder.js'
import { createHttpClipStreamOpener } from '../recorded/clip-stream-http.js'
import type { ClipPlaces } from './clip-places.js'
import { OneClip } from './clip-player.js'

export interface ClipViewerDeps extends CameraQualitiesDeps {
  readonly access: ClipAccess
  /** Shared by every connection of the hub. */
  readonly places: ClipPlaces
  readonly ffmpegPath: () => string | null
  /** Starts the encoder of the sound. Absent: a child process. */
  readonly spawn?: AudioChildSpawn
  /** Takes the bytes of a clip that was dialled. Absent: over HTTP. */
  readonly open?: ClipStreamOpener
  /** Who watches: the clips of a person are counted over all their connections. */
  readonly person: string
}

/** The clips that one connection plays (planning#1368). */
export class ConnectionClips implements ClipViewer {
  private readonly playing = new Set<OneClip>()
  /** The readers are talkative, and must not use up the lines of the session. */
  private readonly readerLog: LineBudget
  private readonly open: ClipStreamOpener

  constructor(private readonly deps: ClipViewerDeps) {
    this.readerLog = new LineBudget(deps.logger, systemClock)
    this.open = deps.open ?? createHttpClipStreamOpener()
  }

  profiles(deviceId: number): Promise<readonly CamProfile[]> {
    return cameraQualities(this.deps, deviceId)
  }

  play(input: ClipPlayInput): ClipPlayer | null {
    const { places, person, connectionId, access, logger, ffmpegPath } = this.deps
    const { spawn = spawnEncoderChild } = this.deps
    const { open, readerLog } = this
    const place = places.take({ person, connection: connectionId })
    if (place === null) return null
    const clip = new OneClip(input, {
      ...{ access, open, readerLog, connectionId, sound: { logger, spawn, ffmpegPath } },
      ...{ place, left: null },
      onFree: () => {
        place.free()
        this.playing.delete(clip)
      },
    })
    this.playing.add(clip)
    return clip
  }

  close(): void {
    for (const clip of [...this.playing]) clip.close()
  }
}
