import type { HmInterfaceLink, HmInterfaceState } from './homematic-interface-link.js'

/** How often the interfaces are asked while one of them is lost or in doubt. */
const ASK_EVERY_MS = 10_000
/** An interface in doubt that has not answered for this long is down. */
const SILENT_IS_DOWN_MS = 60_000

interface WatchedInterface {
  readonly link: HmInterfaceLink
  /** The library reported it lost: only the library, which reads its values again, brings it back. */
  readonly lost: boolean
  readonly doubtedAt: number
}

const UP: WatchedInterface = { link: 'up', lost: false, doubtedAt: 0 }

export interface HmInterfaceWatchOptions {
  readonly names: readonly string[]
  /** Whether one interface answers right now. */
  readonly ask: (name: string) => Promise<boolean>
  /** An answer, a silence or a push changed one interface; never called for what {@link HmInterfaceWatch.told} says. */
  readonly onChange: (name: string, link: HmInterfaceLink) => void
}

/**
 * The connection of every interface of one CCU session.
 *
 * The library asks its interfaces one after another and waits for the recovery of the first one
 * that is lost (minutes), so when the whole CCU goes away it reports only the first. From that
 * moment the others are `unconfirmed`, and each is asked here, on its own, until every interface is
 * back: an answer or a push makes it `up`, a minute of silence `down`.
 */
export class HmInterfaceWatch {
  #interfaces: ReadonlyMap<string, WatchedInterface>
  #timer: ReturnType<typeof setTimeout> | null = null
  /** The question of now: an answer to an older one says nothing about the interface since. */
  #round = 0

  constructor(private readonly options: HmInterfaceWatchOptions) {
    this.#interfaces = new Map(options.names.map((name) => [name, UP]))
  }

  states(): readonly HmInterfaceState[] {
    return [...this.#interfaces].map(([name, { link }]) => ({ name, link }))
  }

  /** What the library reports of one interface. */
  told(name: string, connected: boolean): void {
    const known = this.#interfaces.get(name)
    if (connected) {
      this.#set(name, UP)
      return
    }
    this.#set(name, { link: 'down', lost: true, doubtedAt: 0 })
    if (known?.lost === true) return
    for (const [other, state] of this.#interfaces) if (state.link === 'up') this.#doubt(other)
    this.#askAll()
  }

  /** A value pushed over the interface: it is alive, unless the library says it is lost. */
  heard(name: string): void {
    const state = this.#interfaces.get(name)
    if (state === undefined || state.lost || state.link === 'up') return
    this.#set(name, UP)
    this.options.onChange(name, 'up')
  }

  stop(): void {
    this.#round += 1
    this.#cancel()
  }

  #askAll(): void {
    this.#cancel()
    this.#round += 1
    const round = this.#round
    const asked = [...this.#interfaces].filter(([, state]) => !state.lost).map(([name]) => name)
    const answers = asked.map(async (name) => {
      const answered = await this.options.ask(name)
      if (round === this.#round) this.#answer(name, answered)
    })
    void Promise.all(answers).then(() => {
      if (round !== this.#round || !this.#unsettled()) return
      this.#timer = setTimeout(() => this.#askAgain(), ASK_EVERY_MS)
    })
  }

  #askAgain(): void {
    this.#timer = null
    if (this.#unsettled()) this.#askAll()
  }

  #answer(name: string, answered: boolean): void {
    const state = this.#interfaces.get(name)
    if (state === undefined || state.lost) return
    if (answered) {
      this.heard(name)
    } else if (state.link === 'up') {
      this.#doubt(name)
      this.options.onChange(name, 'unconfirmed')
    } else if (state.link === 'unconfirmed' && Date.now() - state.doubtedAt >= SILENT_IS_DOWN_MS) {
      this.#set(name, { ...state, link: 'down' })
      this.options.onChange(name, 'down')
    }
  }

  #doubt(name: string): void {
    this.#set(name, { link: 'unconfirmed', lost: false, doubtedAt: Date.now() })
  }

  #unsettled(): boolean {
    return [...this.#interfaces.values()].some((state) => state.link !== 'up')
  }

  #set(name: string, state: WatchedInterface): void {
    this.#interfaces = new Map([...this.#interfaces, [name, state]])
  }

  #cancel(): void {
    if (this.#timer !== null) clearTimeout(this.#timer)
    this.#timer = null
  }
}
