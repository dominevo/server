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
 * origin once, and does its action only if the origin is in its state at that moment.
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
import { allVocabActions } from '../../device/cap-vocabulary/action-index.js'
import { LINKED_TRIGGER_TEMPLATE_ID } from '../../template/linked-trigger.js'
import type { TimerHandle } from '../hold.js'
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

/** Whether some command changes this field: only then can a circle of links pass through it. */
function isCommanded(cap: string, field: string): boolean {
  return allVocabActions().some(
    ({ cap: of, action }) =>
      of === cap &&
      (action.effect?.field === field || (action.sideEffects ?? []).some((s) => s.field === field)),
  )
}

/** How long the pause of a link from this leaf is; null: it is never braked. */
export function linkPauseMs(recipe: AutomationRecipe, leaf: AutomationEventLeaf): number | null {
  if (recipe.template?.templateId !== LINKED_TRIGGER_TEMPLATE_ID) return null
  if (leaf.kind !== 'device-becomes' || typeof leaf.becomes !== 'boolean') return null
  if (!isCommanded(leaf.cap, leaf.fieldPath)) return null
  const targets = recipe.actions.flatMap((action) =>
    action.kind === 'command' && action.target.kind === 'devices' ? action.target.ids : [],
  )
  if (targets.length === 0) return null
  const downwards = targets.some((id) => id < leaf.deviceId)
  return LINK_BRAKE_PAUSE_MS + (downwards ? LINK_BRAKE_STAGGER_MS : 0)
}

/** Whether a start may go on: `braked` = the pause begins with it, `paused` = it is running. */
export type LinkBrakeAnswer = 'go' | 'braked' | 'paused'

export interface LinkBrakeDeps {
  readonly clock: Pick<AutomationClock, 'now' | 'setTimeout' | 'clearTimeout'>
  readonly pauseMs: number
  /** How long to wait before the origin is read again when it is not known. */
  readonly retryMs: number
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
    return 'braked'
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
  }
}
