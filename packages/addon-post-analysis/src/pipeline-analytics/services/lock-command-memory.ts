/**
 * WHICH COMMAND OPENED THE LOCK (planning#1683).
 *
 * A lock that is opened through the hub names nobody: it reports "remotely" at best. The hub
 * knows who asked, and says so when the command settles (`DeviceCommandSettled`). This remembers
 * the lock commands of the last seconds and answers whether ONE of them explains an opening.
 *
 * It never guesses. A command explains an edge only inside the window `readLockOperation` uses,
 * when it opens, when it succeeded, and when nothing else was asked of the lock around it: two
 * actors, or a failed or a locking command after it, is a doubt, and a doubt is no cause. A lock
 * that locked has used up what came before it.
 *
 * In memory only, from an event that may be lost: a lost one reads as "not known", never as
 * somebody else.
 */
import {
  type DeviceCommandSettledEvent,
  LOCK_OPERATION_WINDOW_MS,
  type TransitionActor,
} from '@dominevo/types'

const OPENS: ReadonlySet<string> = new Set(['lock.unlock', 'lock.open'])
const LOCKS = 'lock.lock'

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

  /** Remember a settled command; anything but a lock's is ignored. */
  record(event: DeviceCommandSettledEvent): void {
    if (!OPENS.has(event.action) && event.action !== LOCKS) return
    const recent = (this.commands.get(event.deviceId) ?? []).filter(
      (c) => event.at - c.at <= 2 * LOCK_OPERATION_WINDOW_MS,
    )
    this.commands.set(event.deviceId, [...recent, event])
  }

  /** The lock locked: no command from before it explains a later opening. */
  locked(deviceId: number, atMs: number): void {
    const later = (this.commands.get(deviceId) ?? []).filter((c) => c.at > atMs)
    if (later.length === 0) this.commands.delete(deviceId)
    else this.commands.set(deviceId, later)
  }

  /** Who asked for the opening seen at `atMs`. */
  causeOf(deviceId: number, atMs: number): LockCommandCause {
    const near = (this.commands.get(deviceId) ?? [])
      .filter((c) => Math.abs(c.at - atMs) <= LOCK_OPERATION_WINDOW_MS)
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
