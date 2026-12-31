import { errMsg, type IScopedLogger } from '@dominevo/types'
import { classRoleOf } from './esphome-board-controls.js'
import { decodeLightOn, decodeSwitch } from './esphome-decode.js'
import type { EspCommand, EspEntity, EspLink, EspState } from './esphome-link.js'

/**
 * A command is a write with no answer. When the other end of the connection is already gone the
 * write is still accepted, the link drops right after, and the command is lost. So the last command
 * of each entity is kept until the board is HEARD about that entity: the wire protocol has no
 * acknowledgement, and the state of the commanded entity is the one inbound message that says
 * something about it (a ping or another entity's reading may have left the board before the command
 * reached it). A command still unheard when the link closes is sent once more on the next one.
 */

/** How long after its first send a command may still be sent again. */
export const RESEND_WINDOW_MS = 15_000

/** How far a reported fraction may sit from the commanded one and still be it (float32 on the wire). */
const FRACTION_TOLERANCE = 0.01

export interface EspCommandOrigin {
  readonly deviceId: number
  readonly logger: IScopedLogger
}

interface Unheard {
  readonly command: EspCommand
  readonly origin: EspCommandOrigin
  readonly sentAt: number
  /** `sent`: on a live link. `lost`: that link closed. `resent`: sent again, never a third time. */
  readonly phase: 'sent' | 'lost' | 'resent'
  /** `resent` only: the new session has not said yet what the entity was before the resend. */
  readonly awaitingFirstState: boolean
}

/**
 * Only a command that names an end state may be repeated. A button press is an event, and a cover
 * that opens a way in moves only when the person presses; an entity the board does not list has no
 * known class, so it is not repeated either.
 */
function mayBeRepeated(command: EspCommand, entity: EspEntity | undefined): boolean {
  if (entity === undefined) return false
  switch (command.type) {
    case 'button':
      return false
    case 'cover':
      return (
        classRoleOf({ kind: 'cover', deviceClass: entity.deviceClass }) === undefined &&
        (command.stop === true || command.position !== undefined)
      )
    case 'switch':
    case 'light':
    case 'number':
    case 'select':
      return true
  }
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
    if (!mayBeRepeated(command, entity)) return
    this.board(brokerId).set(command.id, {
      command,
      origin,
      sentAt: this.now(),
      phase: 'sent',
      awaitingFirstState: false,
    })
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
        // Older than the window it can never go again, and it may well have arrived: not a warning.
        if (this.now() - kept.sentAt > RESEND_WINDOW_MS) this.drop(brokerId, kept.command.id)
        else this.board(brokerId).set(kept.command.id, { ...kept, phase: 'lost' })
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
    if (!mayBeRepeated(command, entity)) return this.giveUp(brokerId, kept, 'must-not-repeat')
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
