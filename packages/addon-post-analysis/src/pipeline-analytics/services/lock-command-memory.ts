/**
 * WHICH COMMAND OPENED THE LOCK (planning#1683).
 *
 * A lock that is opened through the hub names nobody: it reports "remotely" at best. The hub
 * knows who asked, and says so when the command settles (`DeviceCommandSettled`). This remembers
 * the lock commands of the last seconds and answers whether ONE of them explains an opening.
 *
 * It never guesses. A command explains an edge only when it was asked for BEFORE it (the event's
 * `at` is the request, not the answer), inside the window `readLockOperation` uses, when it opens,
 * when its call returned, and when nothing else was asked of the lock in between: two actors, or a
 * failed or a locking command after it, is a doubt, and a doubt is no cause. A lock that locked
 * has used up what came before it. The event comes when the call ends, so a command still running
 * explains nothing yet, whoever sent it (a person, an automation, a service in its own process).
 *
 * In memory only, from an event that may be lost: a lost one reads as "not known", never as
 * somebody else.
 */
import {
  type DeviceCommandSettledEvent,
  LOCK_OPERATION_WINDOW_MS,
  type TransitionActor,
} from '@dominevo/types'

/** How far the clock that stamped the edge may run behind the one that stamped the request. */
export const LOCK_COMMAND_CLOCK_SKEW_MS = 100

const OPENS: ReadonlySet<string> = new Set(['lock.unlock', 'lock.open'])
const LOCKS = 'lock.lock'
const REMEMBERED_MS = 2 * LOCK_OPERATION_WINDOW_MS

export type LockCommandCause =
  | { readonly verdict: 'one'; readonly actor: TransitionActor }
  | { readonly verdict: 'none' }
  | { readonly verdict: 'doubt' }

/** Two presses of the same person are one cause; a run id is not who asked. */
function actorKey(actor: TransitionActor): string {
  switch (actor.kind) {
    case 'user':
      return `user:${actor.userId}`
    case 'addon':
      return `addon:${actor.addonId}:${actor.onBehalf?.principalId ?? ''}`
    case 'action':
      return `action:${actor.actionId}:${actor.automationId ?? ''}`
    case 'scheduler':
      return `scheduler:${actor.addonId}:${actor.schedulerId}`
    case 'composition':
      return `composition:${actor.owner}`
    case 'node':
      return `node:${actor.nodeId}`
    case 'device':
      return 'device'
  }
}

export class LockCommandMemory {
  private readonly commands = new Map<number, readonly DeviceCommandSettledEvent[]>()
  /** When each lock was seen to lock, for as long as a command is remembered. */
  private readonly lockings = new Map<number, readonly number[]>()

  /** Remember a settled command; anything but a lock's is ignored. */
  record(event: DeviceCommandSettledEvent): void {
    if (!OPENS.has(event.action) && event.action !== LOCKS) return
    const recent = (this.commands.get(event.deviceId) ?? []).filter(
      (c) => event.at - c.at <= REMEMBERED_MS,
    )
    this.commands.set(event.deviceId, [...recent, event])
  }

  /** The lock locked: no command from before it, even one heard of later, explains a later opening. */
  locked(deviceId: number, atMs: number): void {
    const recent = (this.lockings.get(deviceId) ?? []).filter((at) => atMs - at <= REMEMBERED_MS)
    this.lockings.set(deviceId, [...recent, atMs])
  }

  /** Was the last thing asked of the lock before `atMs`, and carried out, to LOCK? */
  toldToLock(deviceId: number, atMs: number): boolean {
    const last = (this.commands.get(deviceId) ?? [])
      .filter((c) => c.at > atMs - LOCK_OPERATION_WINDOW_MS && c.at <= atMs)
      .toSorted((a, b) => a.at - b.at)
      .at(-1)
    return last !== undefined && last.action === LOCKS && last.outcome === 'ok'
  }

  /** Who asked for the opening seen at `atMs`. */
  causeOf(deviceId: number, atMs: number): LockCommandCause {
    const usedUpTo = Math.max(
      atMs - LOCK_OPERATION_WINDOW_MS - 1,
      ...(this.lockings.get(deviceId) ?? []).filter((at) => at < atMs),
    )
    const near = (this.commands.get(deviceId) ?? [])
      .filter((c) => c.at > usedUpTo && c.at <= atMs + LOCK_COMMAND_CLOCK_SKEW_MS)
      .toSorted((a, b) => a.at - b.at)
    const first = near.findIndex((c) => OPENS.has(c.action) && c.outcome === 'ok')
    const cause = near[first]
    if (cause === undefined) return { verdict: 'none' }
    const key = actorKey(cause.actor)
    const alone = near
      .slice(first)
      .every((c) => OPENS.has(c.action) && c.outcome === 'ok' && actorKey(c.actor) === key)
    return alone ? { verdict: 'one', actor: cause.actor } : { verdict: 'doubt' }
  }
}
