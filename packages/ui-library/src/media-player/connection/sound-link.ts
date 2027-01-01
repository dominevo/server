/**
 * The second connection of a page to its hub, for sound alone. Sound that shares a connection with
 * pictures waits behind them whenever a packet of theirs is sent again; on a connection of its own it
 * does not. It is made only where that was seen to happen and somebody listens, it is the only one of
 * its kind on the page, and it is let go a while after the last listener. A hub that refuses it, or
 * does not offer streams without pictures, leaves the sound where it is: nothing is tried again by
 * itself, and nobody is told.
 */
import type { HubLink, HubWord } from './hub-link'
import type { MediaConnection } from './media-connection'

/** Nobody listens for so long: the connection goes. */
export const SOUND_IDLE_CLOSE_MS = 30_000
/** One that ended by itself is not made again sooner, and only when sound is seen to be late again. */
export const SOUND_AGAIN_MS = 60_000

/** Somebody on the page whose sound, or talk, would go over the connection for sound. */
export interface SoundHold {
  /** `null`: there is none for now, and the sound stays on the connection of the page. */
  acquire(signal?: AbortSignal): Promise<MediaConnection | null>
  /** It ended under a stream that was on it. */
  lost(connection: MediaConnection): void
  release(): void
}

export interface SoundLinkInput {
  /** A link like the one of the page, for this address. It is asked for once. */
  readonly makeLink: () => HubLink
  /** What the hub said of itself on the connection of the page. */
  readonly hubWord: () => HubWord | null
  readonly now: () => number
}

export class SoundLink {
  private made: HubLink | null = null
  private readonly holds = new Set<SoundHold>()
  private readonly told = new Set<() => void>()
  /** Sound was seen to arrive late behind the pictures, at this address. */
  private isWeak = false
  /** The hub did not give one: not again at this address. */
  private isRefused = false
  private lostAt: number | null = null
  /** Closed here, on purpose: their end is no loss. */
  private readonly let = new WeakSet<MediaConnection>()
  private connection: MediaConnection | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly input: SoundLinkInput) {}

  /** Sound that is asked for now belongs on the connection for sound. */
  get isWanted(): boolean {
    if (!this.isWeak || this.isRefused || this.lostAt !== null) return false
    return this.input.hubWord()?.features.includes('sound-only') === true
  }

  /** A view heard its sound arrive after its moment, or steadily late. */
  weakSeen(): void {
    const { lostAt } = this
    const mayAgain = lostAt !== null && this.input.now() - lostAt >= SOUND_AGAIN_MS
    if (this.isWeak && !mayAgain) return
    this.isWeak = true
    if (mayAgain) this.lostAt = null
    this.tells()
  }

  /** @returns stops telling. Told when `isWanted` may have changed. */
  onChanged(told: () => void): () => void {
    this.told.add(told)
    return () => {
      this.told.delete(told)
    }
  }

  hold(): SoundHold {
    const hold: SoundHold = {
      acquire: (signal) => this.acquire(hold, signal),
      lost: (connection) => this.lost(connection),
      release: () => {
        if (!this.holds.delete(hold)) return
        if (this.holds.size === 0) this.idles()
      },
    }
    this.holds.add(hold)
    this.stopIdling()
    return hold
  }

  /** The same hub at another address: what was seen and refused there says nothing of this one. */
  moved(hubUrl: string): void {
    this.lets()
    this.made?.moveTo(hubUrl)
    this.isWeak = false
    this.isRefused = false
    this.lostAt = null
    this.tells()
  }

  close(): void {
    this.stopIdling()
    this.lets()
    this.made?.close()
  }

  private async acquire(hold: SoundHold, signal?: AbortSignal): Promise<MediaConnection | null> {
    if (!this.isWanted || !this.holds.has(hold)) return null
    this.made ??= this.input.makeLink()
    const taken = await this.made.acquire({
      atOnce: true,
      ...(signal === undefined ? {} : { signal }),
    })
    // Whoever asked is gone: that says nothing of the hub.
    if (signal?.aborted === true || !this.holds.has(hold)) return null
    if (!taken.ok || !taken.connection.features.includes('sound-only')) {
      this.refused()
      return null
    }
    this.connection = taken.connection
    return taken.connection
  }

  private refused(): void {
    if (this.isRefused) return
    this.isRefused = true
    this.lets()
    this.made?.close()
    this.tells()
  }

  private lost(connection: MediaConnection): void {
    if (this.let.has(connection) || connection !== this.connection) return
    this.connection = null
    this.made?.giveUp(connection)
    this.lostAt = this.input.now()
    this.tells()
  }

  private lets(): void {
    if (this.connection !== null) this.let.add(this.connection)
    this.connection = null
  }

  private idles(): void {
    this.stopIdling()
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.holds.size > 0) return
      this.lets()
      this.made?.close()
    }, SOUND_IDLE_CLOSE_MS)
  }

  private stopIdling(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private tells(): void {
    for (const told of [...this.told]) told()
  }
}
