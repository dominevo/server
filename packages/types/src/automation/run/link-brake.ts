/**
 * The brake of a link that starts from a state (planning#1714).
 *
 * Two devices that follow each other settle on their own only while each reports faster than the
 * other is switched. A plug turned on and off again within the time the lamp takes to answer leaves
 * two changes chasing each other round for ever. No single link can see that: each one is an
 * automation of its own and only ever sends one command. What it can see is that its origin came
 * back to the same state again and again. So a link that started {@link LINK_BRAKE_MAX_STARTS}
 * times within {@link LINK_BRAKE_WINDOW_MS} sends nothing at the next one, for
 * {@link LINK_BRAKE_PAUSE_MS}: the chain is broken, and the others come to rest. Then it reads its
 * origin once, and does its action only if the origin is in its state at that moment. The hub keeps
 * a pause ({@link LinkPauses}), so a stop in the middle does not lose what the link still owes. A
 * link whose action has no result known beforehand, such as a toggle, owes nothing: it only pauses.
 *
 * Two links that chase each other in opposite directions can reach the end of the pause together
 * and swap the states again. So a link towards the device with the lower number waits
 * {@link LINK_BRAKE_STAGGER_MS} longer: the links that go up come to rest first, whatever the
 * circle.
 *
 * Only links are braked, and only from a state a command can change: a door, a motion sensor or a
 * leak cannot be part of a circle of commands, however often they report. A round slower than
 * `LINK_BRAKE_WINDOW_MS / LINK_BRAKE_MAX_STARTS` (5 s) does not meet the brake.
 */
import { actionEffect, allVocabActions } from '../../device/cap-vocabulary/action-index.js'
import { LINKED_TRIGGER_TEMPLATE_ID } from '../../template/linked-trigger.js'
import type { TimerHandle } from '../hold.js'
import type { LinkPause } from '../link-pause.js'
import type { AutomationRecipe } from '../recipe.js'
import type { AutomationEventLeaf } from '../when.js'
import type { AutomationClock } from './host.js'

/** How often a link may start within the window. A person switching a light does not get there. */
export const LINK_BRAKE_MAX_STARTS = 6
export const LINK_BRAKE_WINDOW_MS = 30_000
/** How long a braked link sends nothing. */
export const LINK_BRAKE_PAUSE_MS = 60_000
/** How much longer a link towards a lower device number waits. */
export const LINK_BRAKE_STAGGER_MS = 10_000
/** A pause that ended longer than this before the start is not followed: nobody expects it any more. */
export const LINK_PAUSE_STALE_MS = 10 * 60_000

/** Whether some command changes this field: only then can a circle of links pass through it. */
function isCommanded(cap: string, field: string): boolean {
  return allVocabActions().some(
    ({ cap: of, action }) =>
      of === cap &&
      (action.effect?.field === field || (action.sideEffects ?? []).some((s) => s.field === field)),
  )
}

/** How a link from one leaf is braked. */
export interface LinkBraking {
  readonly pauseMs: number
  /** What the link does, as a pause names it: another target or action is another link. */
  readonly does: string
  /**
   * Whether the link acts once more when the pause is over. One whose action has no result known
   * beforehand (a toggle, a press, a step up) does not: it leads to no state
   * of its own, so doing it late would leave the target in either.
   */
  readonly follows: boolean
}

/** Everything the link does, so that a stored pause is followed only by the link that left it. */
export function linkDoes({ actions }: AutomationRecipe): string {
  return JSON.stringify(actions)
}

/** How a link from this leaf is braked; null: it never is. */
export function linkBrakingOf(
  recipe: AutomationRecipe,
  leaf: AutomationEventLeaf,
): LinkBraking | null {
  if (recipe.template?.templateId !== LINKED_TRIGGER_TEMPLATE_ID) return null
  if (leaf.kind !== 'device-becomes' || typeof leaf.becomes !== 'boolean') return null
  if (!isCommanded(leaf.cap, leaf.fieldPath)) return null
  const commands = recipe.actions.flatMap((action) => (action.kind === 'command' ? [action] : []))
  const targets = commands.flatMap(({ target }) => (target.kind === 'devices' ? target.ids : []))
  if (targets.length === 0) return null
  const downwards = targets.some((id) => id < leaf.deviceId)
  return {
    pauseMs: LINK_BRAKE_PAUSE_MS + (downwards ? LINK_BRAKE_STAGGER_MS : 0),
    does: linkDoes(recipe),
    follows: commands.every(({ actionId, args }) => actionEffect(actionId, args) !== null),
  }
}

/** Whether a start may go on: `braked` = the pause begins with it, `paused` = it is running. */
export type LinkBrakeAnswer = 'go' | 'braked' | 'paused'

export interface LinkBrakeDeps {
  readonly clock: Pick<AutomationClock, 'now' | 'setTimeout' | 'clearTimeout'>
  readonly pauseMs: number
  /** How long to wait before the origin is read again when it is not known. */
  readonly retryMs: number
  /** The pause began, and is over at `until`. */
  readonly onPause: (until: number) => void
  /** The pause is over, whether or not the link followed. */
  readonly onOver: () => void
  /** Whether the origin is in the state of this link now; null: not known. */
  readonly inState: () => Promise<boolean | null>
  /** The pause is over and the origin is in the state of this link. */
  readonly follow: () => void
}

export class LinkBrake {
  private starts: readonly number[] = []
  private timer: TimerHandle | undefined
  private paused = false
  private disposed = false

  constructor(private readonly deps: LinkBrakeDeps) {}

  /** The origin came to the state of this link. */
  start(): LinkBrakeAnswer {
    if (this.paused) return 'paused'
    const now = this.deps.clock.now()
    const recent = this.starts.filter((at) => now - at < LINK_BRAKE_WINDOW_MS)
    if (recent.length < LINK_BRAKE_MAX_STARTS) {
      this.starts = [...recent, now]
      return 'go'
    }
    this.paused = true
    this.starts = []
    this.wait(this.deps.pauseMs)
    this.deps.onPause(now + this.deps.pauseMs)
    return 'braked'
  }

  /** A pause that a previous life of this link left. One that began since is newer. */
  resume(until: number): void {
    if (this.paused || this.disposed) return
    this.paused = true
    this.wait(Math.max(0, until - this.deps.clock.now()))
  }

  dispose(): void {
    this.disposed = true
    if (this.timer !== undefined) this.deps.clock.clearTimeout(this.timer)
    this.timer = undefined
  }

  private wait(ms: number): void {
    this.timer = this.deps.clock.setTimeout(() => {
      this.timer = undefined
      void this.release()
    }, ms)
  }

  /** The pause ends only on an answer: a state that is not known is asked for again (D49). */
  private async release(): Promise<void> {
    const inState = await this.deps.inState().catch(() => null)
    if (this.disposed) return
    if (inState === null) {
      this.wait(this.deps.retryMs)
      return
    }
    this.paused = false
    if (inState) this.deps.follow()
    this.deps.onOver()
  }
}

/** The state a link starts from and what it does: what names its pause. */
export type LinkOrigin = Omit<LinkPause, 'until'>

function sameOrigin(a: LinkOrigin, b: LinkOrigin): boolean {
  return (
    a.deviceId === b.deviceId &&
    a.cap === b.cap &&
    a.fieldPath === b.fieldPath &&
    a.becomes === b.becomes &&
    a.does === b.does
  )
}

/** The pauses of one automation that still owe a follow, kept by the hub across a stop. */
export class LinkPauses {
  private pauses: readonly LinkPause[] = []
  private readonly brakes: Array<{ readonly origin: LinkOrigin; readonly brake: LinkBrake }> = []

  constructor(private readonly persist: (pauses: readonly LinkPause[]) => void) {}

  get used(): boolean {
    return this.brakes.length > 0
  }

  add(origin: LinkOrigin, brake: LinkBrake): void {
    this.brakes.push({ origin, brake })
  }

  began(origin: LinkOrigin, until: number): void {
    this.replace([...this.pauses.filter((p) => !sameOrigin(p, origin)), { ...origin, until }])
  }

  ended(origin: LinkOrigin): void {
    this.replace(this.pauses.filter((p) => !sameOrigin(p, origin)))
  }

  /**
   * What the hub kept, for a run that started at `startedAt`. A pause of a link that now starts from
   * another state or does something else, or one that ended too long before the start, is forgotten there too.
   */
  restore(stored: readonly LinkPause[], startedAt: number): void {
    if (stored.length === 0) return
    const owed = stored.filter(
      (pause) =>
        startedAt - pause.until <= LINK_PAUSE_STALE_MS &&
        this.brakes.some(({ origin }) => sameOrigin(origin, pause)) &&
        !this.pauses.some((p) => sameOrigin(p, pause)),
    )
    // the hub has another list than this one: a pause was dropped, or one began before this answer
    const differs = owed.length !== stored.length || this.pauses.length > 0
    this.pauses = [...this.pauses, ...owed]
    if (differs) this.persist(this.pauses)
    for (const pause of owed) {
      for (const { origin, brake } of this.brakes) {
        if (sameOrigin(origin, pause)) brake.resume(pause.until)
      }
    }
  }

  private replace(pauses: readonly LinkPause[]): void {
    this.pauses = pauses
    this.persist(pauses)
  }
}
