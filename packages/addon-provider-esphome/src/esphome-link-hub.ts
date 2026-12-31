import type { EspCommand, EspLink, EspState } from './esphome-link.js'
import { type EspCommandOrigin, EspUnheardCommands } from './esphome-unheard-commands.js'

/** What a device hears about its board. */
export type EspHubEvent =
  | { readonly kind: 'state'; readonly state: EspState }
  | { readonly kind: 'connected'; readonly link: EspLink }
  | { readonly kind: 'disconnected' }

export type EspHubListener = (event: EspHubEvent) => void

export function boardNotConnected(brokerId: string): Error {
  return new Error(`ESPHome board is not connected (broker ${brokerId})`)
}

/**
 * Per-board rendezvous between the registry (which owns the session) and the
 * devices (which the kernel builds with a `DeviceContext` only, so a live link
 * cannot be a constructor argument). The registry attaches and detaches the
 * link; a device subscribes by `brokerId` and is told when the board is
 * reachable, when it is not, and every state the board reports in between.
 *
 * Commands go through here too, so that one the board was not heard after can be
 * sent again when the board is back ({@link EspUnheardCommands}).
 *
 * In-process on purpose: this addon is hub-only (D952).
 */
export class EspLinkHub {
  readonly #links = new Map<string, EspLink>()
  readonly #listeners = new Map<string, Set<EspHubListener>>()
  readonly #stateUnsubs = new Map<string, () => void>()
  readonly #unheard: EspUnheardCommands

  constructor(now: () => number = () => Date.now()) {
    this.#unheard = new EspUnheardCommands(now)
  }

  /** The live link of a board, or null when it is not reachable. */
  link(brokerId: string): EspLink | null {
    return this.#links.get(brokerId) ?? null
  }

  /** Send a command to a board; one that is not reachable refuses by name. */
  command(brokerId: string, command: EspCommand, origin: EspCommandOrigin): void {
    const link = this.link(brokerId)
    if (link === null) {
      this.#unheard.refused(brokerId, command.id)
      throw boardNotConnected(brokerId)
    }
    // Kept before the write: a write that drops the link at once must find it there.
    this.#unheard.sending(brokerId, command, link, origin)
    try {
      link.command(command)
    } catch (err: unknown) {
      this.#unheard.drop(brokerId, command.id)
      throw err
    }
  }

  /** Publish a freshly opened link; replaces and detaches a previous one. */
  attach(brokerId: string, link: EspLink): void {
    this.detach(brokerId)
    this.#links.set(brokerId, link)
    this.#stateUnsubs.set(
      brokerId,
      link.onState((state) => {
        this.#unheard.heard(brokerId, state)
        this.emit(brokerId, { kind: 'state', state })
      }),
    )
    this.#unheard.linkOpened(brokerId, link)
    this.emit(brokerId, { kind: 'connected', link })
  }

  /** Remove the link of a board and tell its devices. No-op when none is attached. */
  detach(brokerId: string): void {
    const unsub = this.#stateUnsubs.get(brokerId)
    if (unsub !== undefined) unsub()
    this.#stateUnsubs.delete(brokerId)
    if (!this.#links.delete(brokerId)) return
    this.#unheard.linkClosed(brokerId)
    this.emit(brokerId, { kind: 'disconnected' })
  }

  /** The board is being removed or stopped: none of its commands is sent again. */
  forget(brokerId: string): void {
    this.#unheard.forget(brokerId)
  }

  /** Listen to one board. Returns the unsubscribe. */
  subscribe(brokerId: string, listener: EspHubListener): () => void {
    const set = this.#listeners.get(brokerId) ?? new Set<EspHubListener>()
    set.add(listener)
    this.#listeners.set(brokerId, set)
    return () => {
      set.delete(listener)
    }
  }

  clear(): void {
    this.#unheard.clear()
    for (const brokerId of [...this.#links.keys()]) this.detach(brokerId)
    this.#listeners.clear()
  }

  private emit(brokerId: string, event: EspHubEvent): void {
    for (const listener of [...(this.#listeners.get(brokerId) ?? [])]) listener(event)
  }
}

/** The one in-process hub shared by the registry and the device instances. */
export const espLinkHub = new EspLinkHub()
