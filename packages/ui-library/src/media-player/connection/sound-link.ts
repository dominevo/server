/**
 * The second connection of a page to its hub, for sound alone. Sound that shares a connection with
 * pictures waits behind them whenever a packet of theirs is sent again; on a connection of its own it
 * does not. It is made only where that was seen to happen, again and again, and somebody listens; it
 * is the only one of its kind on the page, and it is let go a while after the last listener. One
 * that answers no probe is closed: at once where the page asks, as after sleep, unless it brought
 * something a moment ago or carries a talk (`leastWait`). Nothing else closes it for who is still
 * on it.
 *
 * A hub that does not offer streams without pictures or does not say where it places sound
 * (`sound-clock`: an older one would count this connection as any other), an address it cannot be made at, and an address
 * where it brought the sound no sooner, leave the sound where it is for as long as the page lives. One
 * that is not made, or ends, is not asked for again before sound is seen to be late once more, a while
 * later. Nothing is tried by itself, and nobody is told.
 */
import { ALIVE_ANSWER_MS } from './alive'
import type { Acquired, HubLink, HubWord } from './hub-link'
import { type MediaConnection, PONG_MAX_MS } from './media-connection'

/** Nobody listens for so long: the connection goes. */
export const SOUND_IDLE_CLOSE_MS = 30_000
/** One that ended by itself, or was not made, is not asked for again sooner. */
export const SOUND_AGAIN_MS = 60_000
/** So many times sound was seen to arrive late, within so long: the line is weak. */
export const SOUND_WEAK_SIGNS = 3
export const SOUND_WEAK_WITHIN_MS = 10_000
/** Signs closer than this are one: late sound is said with every frame of it. */
export const SOUND_SIGN_APART_MS = 1_000
/** It brought something, or carried talk, within so long: it is in use, and no short wait judges it. */
export const SOUND_LIVELY_MS = 2_000
/** So many times in a row it could not be made at an address: not there again. */
export const SOUND_DIALS_MAX = 3

/** Somebody on the page whose sound, or talk, would go over the connection for sound. */
export interface SoundHold {
  /** `null`: there is none for now, and the sound stays on the connection of the page. */
  acquire(signal?: AbortSignal): Promise<MediaConnection | null>
  /** It ended under a stream that was on it. */
  lost(connection: MediaConnection): void
  /** Something on it went quiet, or may have: it is closed only if it answers nothing. */
  probe(connection: MediaConnection, withinMs?: number): void
  /** @param hasIdled whoever releases has waited as long as an unused connection does. */
  release(hasIdled?: boolean): void
}

export interface SoundLinkInput {
  /** A link like the one of the page, for this address. It is asked for once. */
  readonly makeLink: () => HubLink
  /** What the hub said of itself on the connection of the page. */
  readonly hubWord: () => HubWord | null
  /** Where the page reaches its hub now. */
  readonly address: () => string
  readonly now: () => number
}

/** No other attempt changes it. */
const isForGood = (taken: Acquired): boolean => {
  if (taken.ok) return !taken.connection.features.includes('sound-only')
  if (taken.kind !== 'failed') return true
  return taken.failure === 'switched-off' || taken.failure === 'ticket-refused'
}

export class SoundLink {
  private made: HubLink | null = null
  private readonly holds = new Set<SoundHold>()
  /** Those that were given the connection, and have not let it go. */
  private readonly on = new Set<SoundHold>()
  /** The one attempt all who ask meanwhile wait for. */
  private dialling: Promise<MediaConnection | null> | null = null
  private readonly told = new Set<() => void>()
  /** When sound was seen to arrive late, the newest last. */
  private signs: readonly number[] = []
  /** Sound was seen to arrive late behind the pictures, at this address. */
  private isWeak = false
  /** Addresses where it cannot be had, or was of no use, for the life of the page. */
  private readonly out = new Set<string>()
  private lostAt: number | null = null
  private dialsFailed = 0
  /** Closed here, on purpose: their end is no loss. */
  private readonly let = new WeakSet<MediaConnection>()
  private connection: MediaConnection | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  /** The page moved: the link follows once nobody is on the connection to the old address. */
  private movesTo: string | null = null

  constructor(private readonly input: SoundLinkInput) {}

  /** Sound that is asked for now belongs on the connection for sound. */
  get isWanted(): boolean {
    if (!this.isWeak || this.lostAt !== null || this.out.has(this.input.address())) return false
    // Somebody is still on the one to the old address: it is not closed under them.
    if (this.movesTo !== null && this.on.size > 0) return false
    const features = this.input.hubWord()?.features
    return features?.includes('sound-only') === true && features.includes('sound-clock')
  }

  /** A view heard its sound arrive after its moment. Once says little: a few times in a row do. */
  weakSeen(): void {
    const now = this.input.now()
    if (now - (this.signs.at(-1) ?? Number.NEGATIVE_INFINITY) < SOUND_SIGN_APART_MS) return
    this.signs = [...this.signs.filter((at) => now - at < SOUND_WEAK_WITHIN_MS), now]
    if (this.signs.length < SOUND_WEAK_SIGNS) return
    const { lostAt } = this
    const mayAgain = lostAt !== null && now - lostAt >= SOUND_AGAIN_MS
    if (this.isWeak && !mayAgain) return
    this.isWeak = true
    if (mayAgain) this.lostAt = null
    this.tells()
  }

  /** On its own connection the sound came no sooner: the line is not what keeps it. */
  noGain(): void {
    this.out.add(this.input.address())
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
      probe: (connection, withinMs) => this.probe(connection, withinMs),
      release: (hasIdled) => this.release(hold, hasIdled === true),
    }
    this.holds.add(hold)
    this.stopIdling()
    return hold
  }

  /**
   * The same hub at another address: what was seen there says nothing of this one. Who is on the
   * connection hears it first and leaves in their own time; only then does it go.
   */
  moved(hubUrl: string): void {
    this.movesTo = hubUrl
    this.isWeak = false
    this.signs = []
    this.lostAt = null
    this.dialsFailed = 0
    this.dialling = null
    this.tells()
    if (this.on.size === 0) this.follows()
  }

  /** The page is back, or its network, or a person asks. */
  tryNow(): void {
    if (this.connection !== null) this.probe(this.connection)
  }

  close(): void {
    this.stopIdling()
    this.on.clear()
    this.lets()
    this.made?.close()
  }

  private follows(): void {
    const { movesTo } = this
    if (movesTo === null) return
    this.movesTo = null
    this.stopIdling()
    this.lets()
    this.made?.moveTo(movesTo)
  }

  private async acquire(hold: SoundHold, signal?: AbortSignal): Promise<MediaConnection | null> {
    this.on.delete(hold)
    if (!this.isWanted || !this.holds.has(hold)) return null
    this.follows()
    this.dialling ??= this.dials()
    const connection = await this.dialling
    // Whoever asked is gone.
    if (signal?.aborted === true || !this.holds.has(hold)) return null
    if (connection !== null) this.on.add(hold)
    return connection
  }

  /** One attempt, and what it says of the hub counts once. */
  private async dials(): Promise<MediaConnection | null> {
    this.made ??= this.input.makeLink()
    const address = this.input.address()
    const taken = await this.made.acquire({ atOnce: true })
    // The page is elsewhere: that says nothing of the hub, and `moved` forgot this attempt.
    if (address !== this.input.address() || this.movesTo !== null) return null
    this.dialling = null
    // Nobody waits any more: neither does that.
    if (this.holds.size === 0) return null
    if (taken.ok && !isForGood(taken)) {
      this.dialsFailed = 0
      this.connection = taken.connection
      return taken.connection
    }
    this.notMade(address, isForGood(taken))
    return null
  }

  private release(hold: SoundHold, hasIdled: boolean): void {
    if (!this.holds.delete(hold)) return
    const wasOn = this.on.delete(hold)
    if (this.movesTo !== null && this.on.size === 0) {
      this.follows()
      // Those who waited for the old one to be left ask anew.
      if (wasOn) this.tells()
      return
    }
    if (this.holds.size > 0) return
    if (hasIdled) this.closes()
    else this.idles()
  }

  private probe(connection: MediaConnection, withinMs = ALIVE_ANSWER_MS): void {
    if (connection !== this.connection || !connection.isOpen) return
    const askedAt = this.input.now()
    connection.ping()
    setTimeout(
      () => {
        if (connection.isOpen && connection.heardAt < askedAt) this.lost(connection)
      },
      Math.max(withinMs, this.leastWait(connection, askedAt)),
    )
  }

  /**
   * The shortest wait that may close it. Where a packet is sent again an answer is late, not missing:
   * one that brought something a moment ago waits as long as a page that asks, and one with a talk
   * on it as long as a line takes to be called dead.
   */
  private leastWait(connection: MediaConnection, now: number): number {
    const { voicedAt } = connection
    if (voicedAt !== null && now - voicedAt < SOUND_LIVELY_MS) return PONG_MAX_MS
    return now - connection.heardAt < SOUND_LIVELY_MS ? ALIVE_ANSWER_MS : 0
  }

  /** @param forGood no other attempt at this address changes it. */
  private notMade(address: string, forGood: boolean): void {
    this.dialsFailed += 1
    this.lets()
    this.made?.close()
    if (forGood || this.dialsFailed >= SOUND_DIALS_MAX) this.out.add(address)
    else this.lostAt = this.input.now()
    this.tells()
  }

  private lost(connection: MediaConnection): void {
    if (this.let.has(connection) || connection !== this.connection) return
    this.connection = null
    this.on.clear()
    // Said first: who hears the end under its stream must not be given another one.
    if (this.movesTo === null) this.lostAt = this.input.now()
    this.made?.giveUp(connection)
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
      if (this.holds.size === 0) this.closes()
    }, SOUND_IDLE_CLOSE_MS)
  }

  private closes(): void {
    this.stopIdling()
    this.lets()
    this.made?.close()
  }

  private stopIdling(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private tells(): void {
    for (const told of [...this.told]) told()
  }
}
