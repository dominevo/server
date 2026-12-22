/**
 * The parked-registry event ledger row (D1210) as the verdicts read it. The
 * rows carry the same structured fields the registry's log lines did, so the
 * verdicts judge the same facts; the free-text `message` is a label only.
 */
import type { ParkedRegistryEventRecord } from '@dominevo/types'
import type { ParkedRegistryEventStore } from '../../store/parked-registry-event-store.js'
import { attempt, type Read } from '../read.js'
import type { RegistryEvent } from './verdict.js'

/** Rows read for one audit window; a window that reaches it is reported incomplete. */
export const REGISTRY_EVENT_READ_LIMIT = 2000

export function toAuditRegistryEvent(row: ParkedRegistryEventRecord): RegistryEvent {
  return {
    kind: row.kind,
    atMs: row.at,
    entryId: row.entryId,
    className: row.className,
    cause: row.cause,
    reason: row.reason,
    absentReads: row.absentReads,
    strikeAgeMs: row.strikeAgeMs,
    parkedForMs: row.parkedForMs,
    armedBy: row.armedBy,
    look: row.look,
    message: `parked registry: ${row.kind}`,
  }
}

export interface RegistryEventsPortDeps {
  /** `null`: the ledger is not open on this runner. */
  readonly store: ParkedRegistryEventStore | null
  /** The registry is fed only on the post-processing node, and a ledger is node-local. */
  readonly isPostProcessingNode: boolean
  readonly designatedNode: () => Promise<string>
}

export interface RegistryEventsRead {
  readonly events: readonly RegistryEvent[]
  readonly complete: boolean
  readonly incompleteReasons: readonly string[]
}

/** The occupancy audit's `registryEvents` port: the ledger window, or the reason it cannot be read here. */
export async function readRegistryEvents(
  deps: RegistryEventsPortDeps,
  input: { deviceId: number; from: number; to: number },
): Promise<Read<RegistryEventsRead>> {
  if (deps.store === null)
    return { ok: false, reason: 'the parked-registry event ledger is not open on this runner' }
  if (!deps.isPostProcessingNode) {
    const designated = await attempt(deps.designatedNode)
    return {
      ok: false,
      reason: `the parked registry runs on the post-processing node${designated.ok ? ` (${designated.value})` : ''}, not on this one, and its ledger is node-local: read it there`,
    }
  }
  const store = deps.store
  const window = await attempt(() => store.window({ ...input, limit: REGISTRY_EVENT_READ_LIMIT }))
  if (!window.ok)
    return {
      ok: false,
      reason: `the parked-registry event ledger could not be read: ${window.reason}`,
    }
  return {
    ok: true,
    value: {
      events: window.value.events.map(toAuditRegistryEvent),
      complete: window.value.complete,
      incompleteReasons: window.value.incompleteReasons,
    },
  }
}
