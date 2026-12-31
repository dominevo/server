import { type DeviceRole, errMsg, type IScopedLogger } from '@dominevo/types'
import { opensAWayIn } from './esphome-board-controls.js'
import { decodeLightOn, decodeSwitch } from './esphome-decode.js'
import type { EspCommand, EspEntity, EspLink, EspState } from './esphome-link.js'

/**
 * A command is a write with no answer. When the other end of the connection is already gone the
 * write is still accepted, the link drops right after, and the command is lost. So the last command
 * of each entity is kept until the board is HEARD about that entity: the wire protocol has no
 * acknowledgement, and the state of the commanded entity is the one inbound message that says
 * something about it (a ping or another entity's reading may have left the board before the command
 * reached it). A command still unheard when the link closes is sent once more on the next one.
 *
 * Nothing that opens a way in is ever sent again: the person near it must see it move at their press
 * and at no other time. When that cannot be told, the command is not repeated either.
 */

/** How long after its first send a command may still be sent again. */
export const RESEND_WINDOW_MS = 15_000

/** How far a reported fraction may sit from the commanded one and still be it (float32 on the wire). */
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

interface Unheard {
  readonly command: EspCommand
  readonly origin: EspCommandOrigin
  readonly sentAt: number
  /** `sent`: on a live link. `lost`: that link closed. `resent`: sent again, never a third time. */
  readonly phase: 'sent' | 'lost' | 'resent'
  /** `unknown` until the facts of the device are read; only `no` is repeated. */
  readonly wayIn: 'unknown' | 'yes' | 'no'
  /** `resent` only: the new session has not said yet what the entity was before the resend. */
  readonly awaitingFirstState: boolean
}

/**
 * Only a command that names an end state may be repeated. A button press is an event, and an entity
 * the board does not list has no known class or name, so it is not repeated either.
 */
function namesAnEndState(command: EspCommand, entity: EspEntity | undefined): boolean {
  if (entity === undefined) return false
  if (command.type === 'button') return false
  return command.type !== 'cover' || command.stop === true || command.position !== undefined
}

const KIND_OF = {
  switch: 'switch',
  light: 'light',
  cover: 'cover',
  button: 'button',
  number: 'number-control',
  select: 'select-control',
} as const

const NO_FACTS: EspWayInFacts = { names: [], roles: [], marked: false }

/** The one way-in rule, over every name and role that stands for the commanded entity. */
function commandOpensAWayIn(
  command: EspCommand,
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

/** The board already reports what the command asks for. */
function isTargetState(command: EspCommand, state: EspState): boolean {
  switch (command.type) {
    case 'switch':
      return state.type === 'switch' && decodeSwitch(state) === command.state
    case 'light':
      return (
        state.type === 'light' &&
        (command.state === undefined || decodeLightOn(state) === command.state) &&
        (command.brightness === undefined ||
          command.state === false ||
          near(state.brightness, command.brightness))
      )
    case 'cover':
      // Still at rest: a cover that is moving passes through positions it was not sent to.
      return (
        state.type === 'cover' &&
        (state.currentOperation ?? 0) === 0 &&
        (command.stop === true ||
          (command.position !== undefined && near(state.position, command.position)))
      )
    case 'number':
      return state.type === 'number' && state.missingState !== true
        ? near(state.state, command.state)
        : false
    case 'select':
      return state.type === 'select' && state.state === command.state
    case 'button':
      return false
  }
}

/** The kept commands of every board. Holds no timer: everything happens on a send or a link event. */
export class EspUnheardCommands {
  readonly #boards = new Map<string, Map<string, Unheard>>()

  constructor(private readonly now: () => number) {}

  /** A command is about to be written to `link`; it replaces the one kept for the entity. */
  sending(brokerId: string, command: EspCommand, link: EspLink, origin: EspCommandOrigin): void {
    this.drop(brokerId, command.id)
    const entity = link.entities().find((candidate) => candidate.id === command.id)
    if (entity === undefined || !namesAnEndState(command, entity)) return
    const opens = commandOpensAWayIn(command, entity, link, NO_FACTS)
    this.board(brokerId).set(command.id, {
      command,
      origin,
      sentAt: this.now(),
      phase: 'sent',
      wayIn: opens ? 'yes' : 'unknown',
      awaitingFirstState: false,
    })
    if (!opens) void this.judge(brokerId, command, entity, link, origin)
  }

  /**
   * Read, while the command is fresh, what the operator says the device is. The write does not wait
   * for it: a command whose answer is not in when the board is back is not repeated.
   */
  private async judge(
    brokerId: string,
    command: EspCommand,
    entity: EspEntity,
    link: EspLink,
    origin: EspCommandOrigin,
  ): Promise<void> {
    try {
      const facts = await origin.wayInFacts()
      const kept = this.#boards.get(brokerId)?.get(command.id)
      // Heard, replaced or forgotten while the read was on its way.
      if (kept === undefined || kept.command !== command) return
      const wayIn = commandOpensAWayIn(command, entity, link, facts) ? 'yes' : 'no'
      this.board(brokerId).set(command.id, { ...kept, wayIn })
    } catch (err: unknown) {
      origin.logger.debug('esphome: what the device opens was not read; no resend for it', {
        tags: { deviceId: origin.deviceId },
        meta: { brokerId, entityId: command.id, error: errMsg(err) },
      })
    }
  }

  /** A newer command for the entity could not be written: the older one is no longer wanted. */
  refused(brokerId: string, entityId: string): void {
    const kept = this.#boards.get(brokerId)?.get(entityId)
    if (kept === undefined) return
    if (kept.phase === 'lost') this.giveUp(brokerId, kept, 'replaced-while-board-away')
    else this.drop(brokerId, entityId)
  }

  /** Forget a command without a word: it was replaced, heard, or never written. */
  drop(brokerId: string, entityId: string): void {
    this.#boards.get(brokerId)?.delete(entityId)
  }

  /** The board reported an entity. */
  heard(brokerId: string, state: EspState): void {
    const kept = this.#boards.get(brokerId)?.get(state.id)
    if (kept === undefined) return
    if (kept.awaitingFirstState && !isTargetState(kept.command, state)) {
      this.board(brokerId).set(state.id, { ...kept, awaitingFirstState: false })
      return
    }
    this.drop(brokerId, state.id)
  }

  linkClosed(brokerId: string): void {
    for (const kept of [...(this.#boards.get(brokerId)?.values() ?? [])]) {
      if (kept.phase === 'resent') this.giveUp(brokerId, kept, 'lost-again')
      else if (kept.phase === 'sent') {
        // Older than the window it can never go again, whatever became of it.
        if (this.now() - kept.sentAt > RESEND_WINDOW_MS) {
          this.giveUp(brokerId, kept, 'link-loss-noticed-too-late')
        } else this.board(brokerId).set(kept.command.id, { ...kept, phase: 'lost' })
      }
    }
  }

  /** The board is connected again and lists its entities: send what was lost. */
  linkOpened(brokerId: string, link: EspLink): void {
    const lost = [...(this.#boards.get(brokerId)?.values() ?? [])].filter((k) => k.phase === 'lost')
    for (const kept of lost) this.sendAgain(brokerId, link, kept)
  }

  /** The board is gone: nothing kept for it will be sent. */
  forget(brokerId: string): void {
    this.#boards.delete(brokerId)
  }

  clear(): void {
    this.#boards.clear()
  }

  private sendAgain(brokerId: string, link: EspLink, kept: Unheard): void {
    const { command, origin } = kept
    if (this.now() - kept.sentAt > RESEND_WINDOW_MS) {
      return this.giveUp(brokerId, kept, 'board-back-too-late')
    }
    const entity = link.entities().find((candidate) => candidate.id === command.id)
    if (entity === undefined) return this.giveUp(brokerId, kept, 'entity-no-longer-listed')
    if (kept.wayIn === 'unknown') return this.giveUp(brokerId, kept, 'way-in-not-known')
    // Asked again of the new list: the firmware may have given the entity a class or another name.
    if (kept.wayIn === 'yes' || commandOpensAWayIn(command, entity, link, NO_FACTS)) {
      return this.giveUp(brokerId, kept, 'opens-a-way-in')
    }
    const known = link.snapshot().find((state) => state.id === command.id)
    if (known !== undefined && isTargetState(command, known)) {
      return this.drop(brokerId, command.id)
    }
    this.board(brokerId).set(command.id, {
      ...kept,
      phase: 'resent',
      awaitingFirstState: known === undefined,
    })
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

  private board(brokerId: string): Map<string, Unheard> {
    const board = this.#boards.get(brokerId) ?? new Map<string, Unheard>()
    this.#boards.set(brokerId, board)
    return board
  }
}
