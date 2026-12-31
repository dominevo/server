import { type DeviceRole, errMsg, type IScopedLogger } from '@dominevo/types'
import { opensAWayIn } from './esphome-board-controls.js'
import { decodeLightOn, decodeSwitch } from './esphome-decode.js'
import type { EspCommand, EspEntity, EspLink, EspState } from './esphome-link.js'

/**
 * A command is a write with no answer. When the other end of the connection is already gone the
 * write is still accepted, the link drops right after, and the command is lost. So the last command
 * of an entity is kept until the board is HEARD about that entity: the wire protocol has no
 * acknowledgement, and the state of the commanded entity is the one inbound message that says
 * something about it (a ping or another entity's reading may have left the board before the command
 * reached it).
 *
 * A command still unheard when the link closes is sent once more, and only when nobody touched the
 * thing meanwhile: the first state of the entity on the next session must be at rest and equal to
 * the one known just before the command.
 *
 * Only a cover, a light or an outlet is ever repeated. Any other switch may act like a button (a
 * restart, a pulse relay), and nothing that opens a way in is repeated: the person near it must see
 * it move at their press and at no other time. When that cannot be told, it is not repeated either.
 */

/** How long after its first send a command may still be sent again. */
export const RESEND_WINDOW_MS = 15_000

/** How far two reported fractions may sit apart and still be the same (float32 on the wire). */
const FRACTION_TOLERANCE = 0.01

/** What the hub knows of the device a command came from, beyond what the board lists. */
export interface EspWayInFacts {
  /** What the operator calls the device and its board, and the rooms they are in. */
  readonly names: readonly string[]
  readonly roles: readonly DeviceRole[]
  /** A way in by what was stored of the control, when no name says it any more. */
  readonly marked: boolean
}

export interface EspCommandOrigin {
  readonly deviceId: number
  readonly logger: IScopedLogger
  readonly wayInFacts: () => Promise<EspWayInFacts>
}

/** Starts a one-shot timer and returns its cancel. */
export type EspResendTimer = (run: () => void, delayMs: number) => () => void

const defaultTimer: EspResendTimer = (run, delayMs) => {
  const timer = setTimeout(run, delayMs)
  // not-a-state-poll: the end of one command's resend window, reads no state
  timer.unref()
  return () => clearTimeout(timer)
}

interface Unheard {
  readonly command: RepeatableCommand
  /** What the entity said just before the command; undefined when it had said nothing. */
  readonly before: EspState | undefined
  readonly origin: EspCommandOrigin
  readonly sentAt: number
  /**
   * `sent`: on a live link. `lost`: that link closed. `awaiting`: the board is back and the entity
   * has not said anything yet. `resent`: sent again, never a third time.
   */
  readonly phase: 'sent' | 'lost' | 'awaiting' | 'resent'
  /** `unknown` until the facts of the device are read; only `no` is repeated. */
  readonly wayIn: 'unknown' | 'yes' | 'no'
  /** `awaiting` only: the session waited on, and the end of the wait. */
  readonly session?: { readonly link: EspLink; readonly cancel: () => void }
}

/** Only an end state of a cover, a light or an outlet, and never of a setting or a diagnostic. */
function mayBeRepeated(
  command: EspCommand,
  entity: EspEntity,
): command is Extract<EspCommand, { type: 'switch' | 'light' | 'cover' }> {
  if (entity.category !== 'none') return false
  switch (command.type) {
    case 'cover':
      // A stop names no state to compare with: it only replaces the kept move.
      return command.position !== undefined && command.stop !== true
    case 'light':
      return true
    case 'switch':
      return entity.deviceClass === 'outlet'
    case 'button':
    case 'number':
    case 'select':
      return false
  }
}

type RepeatableCommand = Extract<EspCommand, { type: 'switch' | 'light' | 'cover' }>

const KIND_OF = {
  switch: 'switch',
  light: 'light',
  cover: 'cover',
} as const

const NO_FACTS: EspWayInFacts = { names: [], roles: [], marked: false }

/** The one way-in rule, over every name and role that stands for the commanded entity. */
function commandOpensAWayIn(
  command: RepeatableCommand,
  entity: EspEntity,
  link: EspLink,
  facts: EspWayInFacts,
): boolean {
  const board = link.info()
  const child = { kind: KIND_OF[command.type], deviceClass: entity.deviceClass }
  const names = [entity.name, board.name, board.friendlyName, ...facts.names]
  return (
    names.some((name) =>
      opensAWayIn({ child, name, ...(facts.marked ? { wayIn: true as const } : {}) }),
    ) || facts.roles.some((role) => opensAWayIn({ child, name: '', role }))
  )
}

const near = (reported: number | undefined, wanted: number): boolean =>
  Math.abs((reported ?? 0) - wanted) < FRACTION_TOLERANCE

const isMoving = (state: EspState): boolean =>
  state.type === 'cover' && (state.currentOperation ?? 0) !== 0

/** The entity reads as it did: nobody touched it in between. */
function isUnchanged(before: EspState, now: EspState): boolean {
  if (isMoving(before)) return false
  switch (before.type) {
    case 'switch':
      return now.type === 'switch' && decodeSwitch(now) === decodeSwitch(before)
    case 'light':
      return (
        now.type === 'light' &&
        decodeLightOn(now) === decodeLightOn(before) &&
        (!decodeLightOn(before) || near(now.brightness, before.brightness ?? 0))
      )
    case 'cover':
      return now.type === 'cover' && near(now.position, before.position ?? 0)
    default:
      return false
  }
}

/** The kept commands of every board. */
export class EspUnheardCommands {
  readonly #boards = new Map<string, Map<string, Unheard>>()

  constructor(
    private readonly now: () => number,
    private readonly timer: EspResendTimer = defaultTimer,
  ) {}

  /** A command is about to be written to `link`; it replaces the one kept for the entity. */
  sending(brokerId: string, command: EspCommand, link: EspLink, origin: EspCommandOrigin): void {
    this.drop(brokerId, command.id)
    const entity = link.entities().find((candidate) => candidate.id === command.id)
    if (entity === undefined || !mayBeRepeated(command, entity)) return
    const opens = commandOpensAWayIn(command, entity, link, NO_FACTS)
    this.put(brokerId, {
      command,
      origin,
      before: link.snapshot().find((state) => state.id === command.id),
      sentAt: this.now(),
      phase: 'sent',
      wayIn: opens ? 'yes' : 'unknown',
    })
    if (!opens) void this.judge(brokerId, command, entity, link, origin)
  }

  /**
   * Read, while the command is fresh, what the operator says the device is. The write does not wait
   * for it: a command whose answer is not in when it would be repeated is not repeated.
   */
  private async judge(
    brokerId: string,
    command: RepeatableCommand,
    entity: EspEntity,
    link: EspLink,
    origin: EspCommandOrigin,
  ): Promise<void> {
    try {
      const facts = await origin.wayInFacts()
      const kept = this.get(brokerId, command.id)
      // Heard, replaced or forgotten while the read was on its way.
      if (kept === undefined || kept.command !== command) return
      const wayIn = commandOpensAWayIn(command, entity, link, facts) ? 'yes' : 'no'
      this.put(brokerId, { ...kept, wayIn })
    } catch (err: unknown) {
      origin.logger.debug('esphome: what the device opens was not read; no resend for it', {
        tags: { deviceId: origin.deviceId },
        meta: { brokerId, entityId: command.id, error: errMsg(err) },
      })
    }
  }

  /** A command found the board away: the person is acting again, nothing older is wanted. */
  refused(brokerId: string): void {
    for (const kept of this.all(brokerId)) {
      this.giveUp(brokerId, kept, 'command-refused-board-away')
    }
  }

  /** Forget a command without a word: it was replaced, heard, or never written. */
  drop(brokerId: string, entityId: string): void {
    this.get(brokerId, entityId)?.session?.cancel()
    this.#boards.get(brokerId)?.delete(entityId)
  }

  /** The board reported an entity. */
  heard(brokerId: string, state: EspState): void {
    const kept = this.get(brokerId, state.id)
    if (kept === undefined) return
    if (kept.session === undefined) return this.drop(brokerId, state.id)
    this.sendAgain(brokerId, kept, kept.session.link, state)
  }

  linkClosed(brokerId: string): void {
    for (const kept of this.all(brokerId)) {
      if (kept.phase === 'resent') this.giveUp(brokerId, kept, 'lost-again')
      else if (kept.phase === 'awaiting') {
        kept.session?.cancel()
        this.put(brokerId, { ...kept, phase: 'lost', session: undefined })
      } else if (kept.phase === 'sent') {
        // Older than the window it can never go again, whatever became of it.
        if (this.now() - kept.sentAt > RESEND_WINDOW_MS) {
          this.giveUp(brokerId, kept, 'link-loss-noticed-too-late')
        } else this.put(brokerId, { ...kept, phase: 'lost' })
      }
    }
  }

  /** The board is connected again and lists its entities: wait for what each lost one says. */
  linkOpened(brokerId: string, link: EspLink): void {
    for (const kept of this.all(brokerId)) {
      if (kept.phase === 'lost') this.await(brokerId, kept, link)
    }
  }

  /** The board is gone or changed: nothing kept for it will be sent. */
  forget(brokerId: string): void {
    for (const kept of this.all(brokerId)) this.drop(brokerId, kept.command.id)
    this.#boards.delete(brokerId)
  }

  clear(): void {
    for (const brokerId of [...this.#boards.keys()]) this.forget(brokerId)
  }

  private await(brokerId: string, kept: Unheard, link: EspLink): void {
    const { command } = kept
    const left = RESEND_WINDOW_MS - (this.now() - kept.sentAt)
    if (left < 0) return this.giveUp(brokerId, kept, 'board-back-too-late')
    const entity = link.entities().find((candidate) => candidate.id === command.id)
    if (entity === undefined) return this.giveUp(brokerId, kept, 'entity-no-longer-listed')
    if (kept.before === undefined) return this.giveUp(brokerId, kept, 'state-before-not-known')
    const cancel = this.timer(() => {
      const waiting = this.get(brokerId, command.id)
      if (waiting !== undefined) this.giveUp(brokerId, waiting, 'no-state-in-time')
    }, left + 1)
    this.put(brokerId, { ...kept, phase: 'awaiting', session: { link, cancel } })
    const state = link.snapshot().find((candidate) => candidate.id === command.id)
    if (state !== undefined) this.heard(brokerId, state)
  }

  /** The entity said what it is on the new session: send the command again, or say why not. */
  private sendAgain(brokerId: string, kept: Unheard, link: EspLink, state: EspState): void {
    const { command, origin, before } = kept
    if (this.now() - kept.sentAt > RESEND_WINDOW_MS) {
      return this.giveUp(brokerId, kept, 'no-state-in-time')
    }
    if (kept.wayIn === 'unknown') return this.giveUp(brokerId, kept, 'way-in-not-known')
    // Asked again of the new list: the firmware may have given the entity another class or name.
    const entity = link.entities().find((candidate) => candidate.id === command.id)
    if (entity === undefined || !mayBeRepeated(command, entity)) {
      return this.giveUp(brokerId, kept, 'must-not-repeat')
    }
    if (kept.wayIn === 'yes' || commandOpensAWayIn(command, entity, link, NO_FACTS)) {
      return this.giveUp(brokerId, kept, 'opens-a-way-in')
    }
    if (isMoving(state)) return this.giveUp(brokerId, kept, 'moving')
    if (before === undefined || !isUnchanged(before, state)) {
      return this.giveUp(brokerId, kept, 'changed-meanwhile')
    }
    kept.session?.cancel()
    this.put(brokerId, { ...kept, phase: 'resent', session: undefined })
    try {
      link.command(command)
    } catch (err: unknown) {
      return this.giveUp(brokerId, kept, 'send-failed', errMsg(err))
    }
    origin.logger.info('esphome: command sent again, the board was not heard after it', {
      tags: { deviceId: origin.deviceId },
      meta: { brokerId, entityId: command.id, afterMs: this.now() - kept.sentAt },
    })
  }

  private giveUp(brokerId: string, kept: Unheard, reason: string, error?: string): void {
    this.drop(brokerId, kept.command.id)
    kept.origin.logger.warn('esphome: command given up', {
      tags: { deviceId: kept.origin.deviceId },
      meta: {
        brokerId,
        entityId: kept.command.id,
        reason,
        afterMs: this.now() - kept.sentAt,
        ...(error === undefined ? {} : { error }),
      },
    })
  }

  private get(brokerId: string, entityId: string): Unheard | undefined {
    return this.#boards.get(brokerId)?.get(entityId)
  }

  private all(brokerId: string): readonly Unheard[] {
    return [...(this.#boards.get(brokerId)?.values() ?? [])]
  }

  private put(brokerId: string, kept: Unheard): void {
    const board = this.#boards.get(brokerId) ?? new Map<string, Unheard>()
    this.#boards.set(brokerId, board)
    board.set(kept.command.id, kept)
  }
}
