import type { CamProfile, MediaAccept } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type {
  ClipPlayer,
  ClipPlayInput,
  OpenRefusal,
  RecordedCommand,
} from '../media-session/index.js'
import type { ClipAccess } from '../recorded/clip-access.js'
import { ClipSourceError, createClipFileSource } from '../recorded/clip-file-source.js'
import { dialAnswerFromError } from '../recorded/clip-stream-dial-answer.js'
import type { ClipStreamDialAnswer, ClipStreamOpener } from '../recorded/clip-stream-feeder.js'
import { clampPlaybackRate } from '../recorded/control-protocol.js'
import type { ClipPlace } from './clip-places.js'
import { refusalOf, wordOf } from './clip-refusals.js'
import type { ClipWay, ClipWayDeps } from './clip-way.js'
import { FiledClip } from './filed-clip.js'
import { CLIP_JUMP_WAIT_MS, CLIP_RATES_WAIT_MS } from './limits.js'
import { loggedId, withLoggedId } from './logged-id.js'
import { OpenedClip } from './opened-clip.js'
import { StreamedClip } from './streamed-clip.js'

export interface OneClipDeps extends Omit<ClipWayDeps, 'input' | 'profile'> {
  readonly access: ClipAccess
  readonly open: ClipStreamOpener
  readonly place: Pick<ClipPlace, 'holdsFile' | 'fileIsHere'>
  /** What an `open` of the same page left of this clip a moment ago. */
  readonly left: OpenedClip | null
  /**
   * Nobody works for the clip any more, and nothing of it is held but `left`, which the page may come
   * back for: it is dropped by who takes it.
   */
  readonly onFree: (left: OpenedClip | null) => void
}

const AWAKE = 'authorised'
const BUSY: OpenRefusal = { reason: 'busy', fallback: false }

/** @returns `null` when it takes longer. */
const within = async <T>(answer: Promise<T>, ms: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}

/** What can wait until it is known how the clip is played. */
const canWait = (command: RecordedCommand): boolean => {
  if (command.t === 'setRate') {
    return command.rate > 0 && clampPlaybackRate(command.rate) === command.rate
  }
  return command.t === 'seek' || command.t === 'pause' || command.t === 'resume'
}

/**
 * One clip of one stream (planning#1368). Its provider is asked once, with the first command: for the
 * stream, and for the file when it has no stream to give, as the WebRTC view does (D597). To open a
 * clip is a person's own act, so its camera may be woken for it. Nothing here touches live pictures.
 */
export class OneClip implements ClipPlayer {
  private way: ClipWay | null = null
  private isAsked = false
  private kept: readonly RecordedCommand[] = []
  private accept: MediaAccept | null = null
  private wantsSound: boolean
  private isStopped = false
  private isRefused = false
  private closed = false
  private opened: OpenedClip | null = null
  private did: Readonly<Record<string, unknown>> = {}
  private readonly askedAt = performance.now()
  private readonly profile: CamProfile | null

  constructor(
    private readonly input: ClipPlayInput,
    private readonly deps: OneClipDeps,
  ) {
    this.wantsSound = input.sound
    this.profile = input.profile === 'auto' ? null : input.profile
  }

  get hasSound(): boolean {
    return this.way?.hasSound ?? true
  }

  open(atMs: number): void {
    if (this.isAsked || this.closed) return
    this.isAsked = true
    void this.look(atMs)
  }

  cannot(command: RecordedCommand): string | null {
    if (this.isRefused) return 'the clip is refused'
    if (this.way !== null) return this.way.cannot(command)
    return canWait(command) ? null : 'the clip is not open yet'
  }

  command(command: RecordedCommand): boolean {
    this.isStopped = false
    if (this.way !== null) this.way.command(command)
    else {
      this.kept = [...this.kept.filter(({ t }) => t !== command.t), command]
      this.open(this.input.clip.offsetMs)
    }
    return true
  }

  warm(): void {}

  setProfile(): void {}

  /** It has one quality, and what that needs shows when it plays. */
  needsKbps(): number {
    return 0
  }

  answered(accept: MediaAccept): void {
    this.accept = accept
    this.way?.answered(accept)
  }

  setSound(on: boolean): void {
    this.wantsSound = on
    this.way?.setSound(on)
  }

  settled(seq: number): void {
    this.way?.settled(seq)
  }

  stop(): void {
    this.isStopped = true
    this.kept = []
    this.way?.stop()
  }

  close(): Readonly<Record<string, unknown>> {
    if (this.closed) return this.did
    this.closed = true
    this.did = this.way?.close() ?? {}
    // Else the provider still works for it, and the place is given back when it is done.
    if (this.way !== null || !this.isAsked || this.isRefused) this.free()
    this.way = null
    return this.did
  }

  private free(): void {
    this.deps.onFree(this.opened?.isThere === true ? this.opened : null)
  }

  private async look(offsetMs: number): Promise<void> {
    let found: ClipWay | null = null
    try {
      found = await this.findWay()
    } catch (err) {
      this.refuse(refusalOf('fetch-failed'), errMsg(err))
    }
    if (this.closed) {
      found?.close()
      return this.free()
    }
    if (found === null) return
    this.way = found
    this.begin(found, offsetMs)
  }

  private begin(way: ClipWay, offsetMs: number): void {
    const { kept } = this
    this.kept = []
    if (this.accept !== null) way.answered(this.accept)
    way.setSound(this.wantsSound)
    const seek = kept.find((command) => command.t === 'seek')
    way.open(seek?.atMs ?? offsetMs, seek?.cmd)
    if (this.isStopped) return way.stop()
    for (const command of kept) if (command !== seek && !this.closed) way.command(command)
  }

  private async findWay(): Promise<ClipWay | null> {
    const { access, open } = this.deps
    const { deviceId, clip } = this.input
    const { clipId, provider } = clip
    const { profile } = this
    const handle = { deviceId, clipId, provider, profile, wake: AWAKE } as const
    const shared: ClipWayDeps = { ...this.deps, input: this.input, profile }
    // Sound is asked for whether or not somebody listens now: the stream cannot gain it later, and
    // it costs an encoder here only while somebody does (D1330).
    const dial = (startMs: number): Promise<ClipStreamDialAnswer> =>
      access.dial({ ...handle, audio: 'opus', ...(startMs > 0 ? { startMs } : {}) })
    const streamed = (opened: OpenedClip): ClipWay => {
      this.opened = opened
      const served = opened.dialed.answer.served ?? null
      return new StreamedClip({
        ...{ ...shared, opened, dial, open },
        onShown: (atMs) => this.logShown(atMs, served),
        onRefused: (refusal, detail) => this.refuse(refusal, detail),
      })
    }
    if (this.deps.left !== null) return streamed(this.deps.left)
    const asked = this.kept.find((command) => command.t === 'seek')?.atMs ?? clip.offsetMs
    // A little into the clip the stream is there as soon from its start.
    const from = asked > CLIP_JUMP_WAIT_MS ? Math.round(asked) : 0
    const says = access.rates({ deviceId, provider })
    const dialed = await dial(from)
    if (this.closed) return null
    if (dialed.kind === 'refused') {
      this.refuse(refusalOf(wordOf(dialed)), dialed.detail === '' ? dialed.code : dialed.detail)
      return null
    }
    if (dialed.kind === 'dialed') {
      const rates = await within(says, CLIP_RATES_WAIT_MS)
      if (this.closed) return null
      const startMs = dialed.startsAnywhere === true ? from : 0
      return streamed(new OpenedClip({ answer: dialed, rates, startMs }, open))
    }
    return this.readFile(handle, shared)
  }

  private async readFile(
    handle: Parameters<ClipAccess['readBytes']>[0],
    shared: ClipWayDeps,
  ): Promise<ClipWay | null> {
    const { deviceId, stream } = this.input
    const { place } = this.deps
    if (!place.holdsFile()) {
      this.refuse(BUSY, 'the clips that are open hold too much')
      return null
    }
    /** The provider's own word, which the file source does not hand on. */
    let code = 'fetch-failed'
    const source = createClipFileSource({
      handle,
      read: async (args) => {
        try {
          return await this.deps.access.readBytes(args)
        } catch (err) {
          const answer = dialAnswerFromError(err)
          if (answer.kind === 'refused') code = wordOf(answer)
          throw err
        }
      },
      onLog: (message, data) =>
        this.deps.readerLog.warn(message, {
          tags: { deviceId },
          meta: { stream, ...withLoggedId(this.input.clip.clipId, data) },
        }),
    })
    try {
      const durationMs = await source.durationMs()
      const bytes = await source.readBytes({ deviceId, profile: 'low', startMs: 0 })
      place.fileIsHere(bytes.byteLength)
      if (this.closed) return null
      return new FiledClip({ ...shared, source, bytes, durationMs })
    } catch (err) {
      const isRead = err instanceof ClipSourceError && err.reason === 'fetch-failed'
      const reason = err instanceof ClipSourceError ? err.reason : errMsg(err)
      this.refuse(refusalOf(isRead ? code : reason), isRead ? code : reason)
      return null
    }
  }

  private refuse(refusal: OpenRefusal, detail: string): void {
    if (this.closed || this.isRefused) return
    this.isRefused = true
    const { deviceId, events } = this.input
    this.input.logger.info('media stream: a clip is refused', {
      tags: { deviceId },
      meta: withLoggedId(this.input.clip.clipId, { ...this.facts(), ...refusal, detail }),
    })
    // On the way to live pictures it is their answer that counts.
    if (!this.isStopped) events.refused('open', refusal)
  }

  private logShown(atMs: number, served: string | null): void {
    this.input.logger.info('media stream shows a clip', {
      tags: { deviceId: this.input.deviceId },
      meta: { ...this.facts(), atMs: Math.round(atMs), served, way: 'stream' },
    })
  }

  /** Never the address of the clip. */
  private facts(): Readonly<Record<string, unknown>> {
    const { stream, clip } = this.input
    return {
      ...{ stream, clipId: loggedId(clip.clipId), provider: clip.provider, profile: this.profile },
      waitedMs: Math.round(performance.now() - this.askedAt),
    }
  }
}
