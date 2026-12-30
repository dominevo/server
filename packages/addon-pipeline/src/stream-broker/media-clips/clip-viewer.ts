import type { CamProfile } from '@dominevo/types'
import { type AudioChildSpawn, spawnEncoderChild } from '../aac/aac-encoder-child.js'
import { type CameraQualitiesDeps, cameraQualities } from '../media-recorded/camera-qualities.js'
import type { ClipPlayer, ClipPlayInput, ClipViewer } from '../media-session/index.js'
import { LineBudget } from '../media-session/line-budget.js'
import { systemClock } from '../media-session/session-clock.js'
import type { ClipAccess } from '../recorded/clip-access.js'
import type { ClipStreamOpener } from '../recorded/clip-stream-feeder.js'
import { createHttpClipStreamOpener } from '../recorded/clip-stream-http.js'
import type { ClipPlace, ClipPlaces } from './clip-places.js'
import { OneClip } from './clip-player.js'
import { CLIP_UNASKED_KEPT_MS } from './limits.js'
import type { OpenedClip } from './opened-clip.js'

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

/** A clip that a page was refused for its codec, and may open again in a moment. */
interface LeftClip {
  readonly input: ClipPlayInput
  readonly opened: OpenedClip
  readonly place: ClipPlace
  readonly timer: ReturnType<typeof setTimeout>
}

const isSameCamera = (one: ClipPlayInput, other: ClipPlayInput): boolean =>
  one.deviceId === other.deviceId && one.clip.provider === other.clip.provider
const isSameClip = (one: ClipPlayInput, other: ClipPlayInput): boolean =>
  isSameCamera(one, other) && one.clip.clipId === other.clip.clipId && one.profile === other.profile

/** The clips that one connection plays (planning#1368). */
export class ConnectionClips implements ClipViewer {
  private readonly playing = new Set<OneClip>()
  private left: LeftClip | null = null
  private isClosed = false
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
    const { connectionId, access, logger, ffmpegPath } = this.deps
    const { spawn = spawnEncoderChild } = this.deps
    const { open, readerLog } = this
    const left = this.comeBackFor(input)
    const place = left?.place ?? this.takePlace()
    if (place === null) return null
    const clip = new OneClip(input, {
      ...{ access, open, readerLog, connectionId, sound: { logger, spawn, ffmpegPath } },
      ...{ place, left: left?.opened ?? null },
      onFree: (opened) => {
        this.playing.delete(clip)
        if (opened === null) place.free()
        else this.leave(input, opened, place)
      },
    })
    this.playing.add(clip)
    return clip
  }

  close(): void {
    this.isClosed = true
    for (const clip of [...this.playing]) clip.close()
    this.dropLeft()
  }

  /** One that is left gives way to one that is asked for. */
  private takePlace(): ClipPlace | null {
    const { places, person, connectionId: connection } = this.deps
    const place = places.take({ person, connection })
    if (place !== null || this.left === null) return place
    this.dropLeft()
    return places.take({ person, connection })
  }

  private comeBackFor(input: ClipPlayInput): LeftClip | null {
    const { left } = this
    if (left === null) return null
    if (isSameClip(left.input, input) && left.opened.isThere) {
      clearTimeout(left.timer)
      this.left = null
      return left
    }
    // The camera plays one recording at a time, and this one is not it.
    if (isSameCamera(left.input, input)) this.dropLeft()
    return null
  }

  private leave(input: ClipPlayInput, opened: OpenedClip, place: ClipPlace): void {
    this.dropLeft()
    const timer = setTimeout(() => this.dropLeft(), CLIP_UNASKED_KEPT_MS)
    this.left = { input, opened, place, timer }
    if (this.isClosed) this.dropLeft()
  }

  private dropLeft(): void {
    const { left } = this
    if (left === null) return
    this.left = null
    clearTimeout(left.timer)
    left.opened.drop()
    left.place.free()
  }
}
