/**
 * The open streams: one per person and device, each with a random token, a conversion slot while it
 * is in use, a folder of its own, and exactly one reason when it ends.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  errMsg,
  type IMediaTranscodeProvider,
  type IScopedLogger,
  type MediaConversionSlots,
  type MediaConversionSource,
  type MediaStreamEndReason,
  type MediaStreamState,
  type MediaTranscodePlan,
  type MediaTranscodeRefusal,
  mediaRenditionKbps,
  mediaRenditionOf,
} from '@dominevo/types'
import { type AccessVerdict, createAccess, verdictOf } from './access.js'
import { AHEAD_SEC, BEHIND_SEC, Conversion, type FilmReader } from './conversion.js'
import { DISK_LIMIT_BYTES, type DiskSpace, diskRefusalOf } from './disk-budget.js'
import { buildFilmPlaylist, buildMasterPlaylist, PLAYLIST_FILE } from './playlist.js'
import { SegmentStore } from './segment-store.js'
import { type SubtitleReader, SubtitleRenditions } from './subtitle-renditions.js'

/**
 * Of the slots, those one person may hold: a device names itself, so one person can look like many
 * devices. From three slots up the last one is always somebody else's. With one or two a person may
 * hold them all: a film moved from the phone to the TV needs two for a moment.
 */
export const slotsPerPerson = (limit: number): number => (limit > 2 ? limit - 1 : limit)
export const RENEW_EVERY_MS = 15_000
/** Three renewals missed, and no segment asked for: the slot is free. */
export const SLOT_SILENCE_MS = 45_000
/** A phone that was locked finds its stream again for this long. */
export const SLEEP_MS = 15 * 60_000
export const MAX_AGE_MS = 12 * 60 * 60_000
const TICK_MS = 5_000
/** The kernel kills this addon and its children two seconds after it asked it to end. */
export const SHUTDOWN_MS = 1_500
/**
 * A smaller picture that is made slower than the film plays is stopped and says so (`too-slow`):
 * the player would only stall, again and again. Judged on the child's latest work of this long,
 * picture by picture (`pace.ts`): not on its whole life, and not on what a seek threw away.
 */
export const SLOW_AFTER_MS = 30_000
/**
 * Film the child may be short of its work in that stretch and still not be slow: a hard scene, a
 * busy moment of the hub. Five seconds in thirty: under about 0.83 times the film's pace it ends.
 */
export const SLOW_SLACK_SEC = 5
/** How many ended streams are remembered, to tell their app why. */
const ENDED_KEPT = 64

export interface SessionsDeps {
  readonly source: (input: {
    readonly itemId: string
    readonly userId: string
  }) => Promise<MediaConversionSource>
  readonly read: FilmReader
  readonly readSubtitles: SubtitleReader
  readonly enabled: () => boolean
  /** Streams that may convert at once. A lower number ends none that is open. */
  readonly maxConversions: () => number
  /** Of those, the streams that may make a smaller picture at once. */
  readonly maxEncodes: () => number
  /** Whether detection on this node is slow, and conversions give way to it. */
  readonly detectionBusy: () => boolean
  /** Where a stream's folder goes: read once per stream. */
  readonly folder: () => string
  /** The free space there; `null` when it cannot be read. */
  readonly space: (dir: string) => Promise<DiskSpace | null>
  /** The hub-relative address of a token's own files, without a trailing slash. */
  readonly addressOf: (token: string) => string
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly settleMs?: number
  readonly holdMs?: number
  readonly shutdownMs?: number
}

type StartInput = Parameters<IMediaTranscodeProvider['start']>[0]
type StartResult = Awaited<ReturnType<IMediaTranscodeProvider['start']>>
/** What a stream without a slot waits for. */
type Wait = NonNullable<MediaStreamState['waitingFor']>

/** Bytes a second of film takes in the stream: the rendition's ceiling, or the file's own rate. */
const bytesPerSecOf = (plan: MediaTranscodePlan): number =>
  plan.rendition === undefined
    ? plan.size / plan.durationSec
    : (mediaRenditionKbps(mediaRenditionOf(plan.rendition)) * 1000) / 8

/** The same film made the same way: everything but where the player starts. */
const sameWork = (a: StartInput, b: StartInput): boolean =>
  a.itemId === b.itemId &&
  JSON.stringify({ ...a.plan, startSec: 0 }) === JSON.stringify({ ...b.plan, startSec: 0 })

export class StreamSession {
  readonly streamId = randomUUID()
  /** 192 random bits: the only authority of the public plane. It is written to no log. */
  readonly token = randomBytes(24).toString('base64url')
  readonly tags: Readonly<Record<string, string>>
  /** What `index.m3u8` answers. */
  readonly playlist: string
  /** The picture's own playlist when `playlist` is a master; else `null`. */
  readonly videoPlaylist: string | null
  readonly startedAt: number
  state: MediaStreamState['state'] = 'running'
  heardAt: number
  sleptAt: number | null = null
  /** Since when it has held its slot. */
  runningSince: number

  constructor(
    readonly input: StartInput,
    readonly store: SegmentStore,
    readonly access: () => Promise<AccessVerdict>,
    now: number,
  ) {
    this.tags = { itemId: input.itemId, sessionId: this.streamId }
    const { segmentStartsSec, durationSec, subtitles = [], rendition } = input.plan
    const picture = buildFilmPlaylist(segmentStartsSec, durationSec)
    this.videoPlaylist = subtitles.length === 0 ? null : picture
    this.playlist =
      subtitles.length === 0
        ? picture
        : buildMasterPlaylist(
            subtitles,
            Math.max(1, Math.ceil(bytesPerSecOf(input.plan) * 8)),
            // A smaller picture is SDR whatever the film is; its exact size is the encoder's.
            rendition === undefined ? input.plan : { videoRange: 'SDR' },
          )
    this.startedAt = now
    this.heardAt = now
    this.runningSince = now
  }
}

/** A stream with what makes its segments. */
export interface LiveSession {
  readonly session: StreamSession
  readonly conversion: Conversion
  readonly subtitles: SubtitleRenditions
}

export class StreamSessions {
  private readonly live = new Map<string, LiveSession>()
  private readonly ended = new Map<
    string,
    { readonly userId: string; readonly reason: MediaStreamEndReason }
  >()
  private readonly closing = new Set<Promise<void>>()
  private readonly timer: NodeJS.Timeout
  private down = false

  constructor(private readonly deps: SessionsDeps) {
    this.timer = setInterval(() => void this.tick(), TICK_MS)
    this.timer.unref()
  }

  async start(input: StartInput): Promise<StartResult> {
    const { deps } = this
    const { itemId, userId, plan } = input
    const refuse = (
      reason: MediaTranscodeRefusal,
      detail: Readonly<Record<string, unknown>> = {},
      slots: MediaConversionSlots | null = null,
    ): StartResult => {
      deps.logger.info('conversion refused', {
        tags: { itemId },
        meta: { reason, cause: plan.cause, ...detail },
      })
      return { ok: false, reason, slots }
    }
    if (this.down || !deps.enabled()) return refuse('conversion-off')

    let source: MediaConversionSource
    try {
      source = await deps.source({ itemId, userId })
    } catch (error) {
      return refuse('access-unreadable', { error: errMsg(error) })
    }
    if (source.state !== 'visible') return refuse('not-found', { state: source.state })
    const verdict = verdictOf(source, plan)
    if (verdict.kind !== 'allowed') return refuse('file-changed')

    const folder = deps.folder()
    const usedBytes = this.usedBytes()
    const expectedBytes = Math.round(bytesPerSecOf(plan) * (AHEAD_SEC + BEHIND_SEC))
    const space = await deps.space(folder)
    const disk = diskRefusalOf({ usedBytes, expectedBytes, space })
    if (disk !== null) return refuse(disk, { usedBytes, expectedBytes, ...space })

    // From here to the entry in the map nothing waits: two starts cannot both take the last slot.
    const before = [...this.live.values()].find(
      ({ session }) => session.input.userId === userId && session.input.clientId === input.clientId,
    )
    // The same film, made the same way, asked again by the same device: the same stream, with
    // what it already made. Asleep and unable to wake, it is refused as a new one would be.
    if (before !== undefined && sameWork(before.session.input, input)) {
      const woke = this.wake(before)
      if (woke === 'awake') {
        deps.logger.info('conversion reused', {
          tags: before.session.tags,
          meta: { startSec: Math.round(plan.startSec) },
        })
        return this.started(before.session)
      }
      if (woke !== 'ended') return refuse(woke, {}, this.slotsOf(woke, userId))
    }
    // A device that changes its running film for another adds no conversion: it is never made to
    // wait, not even over a limit that was lowered meanwhile.
    if (before?.session.state !== 'running') {
      if (deps.detectionBusy()) return refuse('detection-busy')
      const slots = this.fullFor(userId)
      if (slots !== null) return refuse('converter-busy', slots, slots)
    }
    // Nor does one that changes a smaller picture for another add an encoder.
    const encodes = before?.session.state === 'running' && this.encodes(before)
    if (plan.rendition !== undefined && !encodes) {
      const slots = this.encodersFull()
      if (slots !== null) return refuse('encoder-busy', slots, slots)
    }
    if (this.down) return refuse('conversion-off')
    if (before !== undefined) this.end(before, 'replaced')

    const entry = this.open(input, folder, verdict.path)
    const { session, conversion } = entry
    this.live.set(session.token, entry)
    deps.logger.info('conversion started', {
      tags: session.tags,
      meta: {
        cause: plan.cause,
        picture: plan.rendition ?? 'copy',
        sound: plan.audioStream === null ? 'none' : plan.convertSound ? 'convert' : 'copy',
        startSec: Math.round(plan.startSec),
        subtitles: plan.subtitles?.length ?? 0,
        segments: plan.segmentStartsSec.length,
      },
    })
    conversion.begin()
    return this.started(session)
  }

  private started(session: StreamSession): StartResult {
    return {
      ok: true,
      streamId: session.streamId,
      url: `${this.deps.addressOf(session.token)}/${PLAYLIST_FILE}`,
      renewEveryMs: RENEW_EVERY_MS,
    }
  }

  async renew(input: {
    readonly streamId: string
    readonly userId: string
  }): Promise<MediaStreamState> {
    const entry = this.ownedBy(input)
    if (entry === undefined) return this.endedState(input)
    const verdict = await this.judge(entry)
    if (verdict.kind === 'ended') return this.endedState(input)
    // One that could not be judged keeps its slot: its segments are refused anyway.
    if (!this.live.has(entry.session.token)) return this.endedState(input)
    const woke = this.wake(entry)
    return {
      state: entry.session.state,
      endReason: null,
      waitingFor: woke === 'awake' || woke === 'ended' ? null : woke,
    }
  }

  async close(input: {
    readonly streamId: string
    readonly userId: string
  }): Promise<MediaStreamState> {
    const entry = this.ownedBy(input)
    if (entry !== undefined) await this.end(entry, 'closed')
    return this.endedState(input)
  }

  byToken(token: string): LiveSession | null {
    return this.live.get(token) ?? null
  }

  /** The library's word on a stream now; a stream it no longer allows is ended here. */
  async judge(entry: LiveSession): Promise<AccessVerdict> {
    const verdict = await entry.session.access()
    if (verdict.kind === 'ended') void this.end(entry, verdict.reason)
    return verdict
  }

  /** Someone is using this stream. Anything but `awake`: it converts nothing, and why. */
  wake(entry: LiveSession): 'awake' | 'ended' | Wait {
    const { session } = entry
    if (session.state === 'ended') return 'ended'
    session.heardAt = this.deps.now()
    if (session.state === 'running') return 'awake'
    if (this.deps.detectionBusy()) return 'detection-busy'
    if (this.fullFor(session.input.userId) !== null) return 'converter-busy'
    if (this.encodes(entry) && this.encodersFull() !== null) return 'encoder-busy'
    session.state = 'running'
    session.sleptAt = null
    session.runningSince = session.heardAt
    this.deps.logger.info('conversion woke up', { tags: session.tags })
    return 'awake'
  }

  /** How many streams hold a slot. */
  get running(): number {
    return this.holders().length
  }

  /** Detection needs the node: the stream that took its slot last ends. */
  stopNewest(detail: Readonly<Record<string, unknown>>): void {
    const [first, ...others] = this.holders()
    if (first === undefined) return
    const newest = others.reduce(
      (last, entry) => (entry.session.runningSince >= last.session.runningSince ? entry : last),
      first,
    )
    void this.end(newest, 'detection-busy', detail)
  }

  /**
   * End every stream and wait until no child and no folder is left, but not for ever: a child stuck
   * in a read of a disk that does not answer cannot even be killed. What it leaves, the next start
   * deletes.
   */
  async shutdown(): Promise<void> {
    this.down = true
    clearInterval(this.timer)
    for (const entry of [...this.live.values()]) void this.end(entry, 'shutdown')
    const limitMs = this.deps.shutdownMs ?? SHUTDOWN_MS
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), limitMs)
    })
    const outcome = await Promise.race([Promise.all(this.closing), late])
    clearTimeout(timer)
    if (outcome === 'late')
      this.deps.logger.warn('conversions did not end in time: their files go at the next start', {
        meta: { streams: this.closing.size, limitMs },
      })
  }

  async tick(): Promise<void> {
    const now = this.deps.now()
    for (const entry of [...this.live.values()]) {
      const { session, conversion } = entry
      if (now - session.startedAt >= MAX_AGE_MS) void this.end(entry, 'max-age')
      else if (this.tooSlow(entry)) void this.end(entry, 'too-slow')
      else if (session.sleptAt !== null) {
        if (now - session.sleptAt >= SLEEP_MS) void this.end(entry, 'lease-expired')
      } else if (now - session.heardAt >= SLOT_SILENCE_MS) {
        session.state = 'sleeping'
        session.sleptAt = now
        this.deps.logger.info('conversion asleep: nobody asks for it', { tags: session.tags })
        entry.subtitles.sleep()
        await conversion.stop()
        try {
          if (session.state === 'sleeping') await session.store.prune(() => false)
        } catch (error) {
          void this.end(entry, 'converter-failed', { error: errMsg(error) })
        }
      }
    }
  }

  // ── internals ──────────────────────────────────────────────────────────

  private open(input: StartInput, folder: string, path: string): LiveSession {
    const { deps } = this
    const { itemId, userId, plan } = input
    const session: StreamSession = new StreamSession(
      input,
      new SegmentStore(join(folder, randomUUID())),
      createAccess({
        ask: () => deps.source({ itemId, userId }),
        version: plan,
        now: deps.now,
      }),
      deps.now(),
    )
    const conversion = new Conversion({
      path,
      plan,
      store: session.store,
      read: deps.read,
      logger: deps.logger,
      tags: session.tags,
      mayWrite: () => this.usedBytes() < DISK_LIMIT_BYTES,
      onFault: (reason, detail) => {
        const entry = this.live.get(session.token)
        if (entry !== undefined) void this.end(entry, reason, detail)
      },
      now: deps.now,
      settleMs: deps.settleMs,
      holdMs: deps.holdMs,
      paceStretchMs: SLOW_AFTER_MS,
    })
    const subtitles = new SubtitleRenditions({
      tracks: plan.subtitles ?? [],
      path,
      videoStream: plan.videoStream,
      durationSec: plan.durationSec,
      dir: session.store.dir,
      read: deps.readSubtitles,
      logger: deps.logger,
      tags: session.tags,
      holdMs: deps.holdMs,
    })
    return { session, conversion, subtitles }
  }

  private usedBytes(): number {
    return [...this.live.values()].reduce((sum, { session }) => sum + session.store.bytes, 0)
  }

  private holders(): readonly LiveSession[] {
    return [...this.live.values()].filter(({ session }) => session.state === 'running')
  }

  private encodes({ session }: LiveSession): boolean {
    return session.input.plan.rendition !== undefined
  }

  /** The limit one more smaller picture would pass; `null`: there is room. */
  private encodersFull(): MediaConversionSlots | null {
    const used = this.holders().filter((entry) => this.encodes(entry)).length
    const limit = Math.min(this.deps.maxEncodes(), this.deps.maxConversions())
    return used >= limit ? { of: 'everybody', used, limit } : null
  }

  /** The numbers behind a wait, for the app. */
  private slotsOf(wait: Wait, userId: string): MediaConversionSlots | null {
    if (wait === 'converter-busy') return this.fullFor(userId)
    return wait === 'encoder-busy' ? this.encodersFull() : null
  }

  /** A smaller picture made slower than the film plays, over its latest work. */
  private tooSlow(entry: LiveSession): boolean {
    if (!this.encodes(entry) || entry.session.state !== 'running') return false
    const { filmSec, workedMs } = entry.conversion.recent
    return workedMs >= SLOW_AFTER_MS && (filmSec + SLOW_SLACK_SEC) * 1000 < workedMs
  }

  /** The limit one more stream of this person would pass; `null`: there is room. */
  private fullFor(userId: string): MediaConversionSlots | null {
    const holders = this.holders()
    const limit = this.deps.maxConversions()
    if (holders.length >= limit) return { of: 'everybody', used: holders.length, limit }
    const own = holders.filter(({ session }) => session.input.userId === userId).length
    const ownLimit = slotsPerPerson(limit)
    return own >= ownLimit ? { of: 'person', own, ownLimit } : null
  }

  private ownedBy(input: {
    readonly streamId: string
    readonly userId: string
  }): LiveSession | undefined {
    return [...this.live.values()].find(
      ({ session }) => session.streamId === input.streamId && session.input.userId === input.userId,
    )
  }

  private endedState(input: {
    readonly streamId: string
    readonly userId: string
  }): MediaStreamState {
    const known = this.ended.get(input.streamId)
    return {
      state: 'ended',
      endReason: known !== undefined && known.userId === input.userId ? known.reason : null,
      waitingFor: null,
    }
  }

  /** The first reason is the only one: the token is dead before anything is waited for. */
  private end(
    entry: LiveSession,
    reason: MediaStreamEndReason,
    detail: Readonly<Record<string, unknown>> = {},
  ): Promise<void> {
    const { session, conversion, subtitles } = entry
    if (!this.live.delete(session.token)) return Promise.resolve()
    // Read before the child is stopped: what it was ended for, not what is left after.
    const { filmSec: recentFilmSec, workedMs: recentMs } = conversion.recent
    const recent =
      reason === 'too-slow'
        ? { recentSpeed: Math.round((recentFilmSec * 10_000) / recentMs) / 10, recentMs }
        : {}
    session.state = 'ended'
    this.ended.set(session.streamId, { userId: session.input.userId, reason })
    const [oldest] = this.ended.keys()
    if (this.ended.size > ENDED_KEPT && oldest !== undefined) this.ended.delete(oldest)

    const close = async (): Promise<void> => {
      try {
        try {
          await Promise.all([conversion.close(), subtitles.close()])
        } finally {
          await session.store.destroy()
        }
      } catch (error) {
        this.deps.logger.warn('the files of an ended conversion could not be deleted', {
          tags: session.tags,
          meta: { error: errMsg(error) },
        })
      }
      const { filmSec, speed } = conversion.produced
      const line = { tags: session.tags, meta: { reason, filmSec, speed, ...recent, ...detail } }
      if (['converter-failed', 'format-changed', 'detection-busy', 'too-slow'].includes(reason))
        this.deps.logger.warn('conversion ended', line)
      else this.deps.logger.info('conversion ended', line)
    }
    const closed = close()
    this.closing.add(closed)
    void closed.finally(() => this.closing.delete(closed))
    return closed
  }
}
