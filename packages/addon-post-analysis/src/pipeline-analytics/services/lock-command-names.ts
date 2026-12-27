/**
 * The name a person knows a command's actor by (planning#1683): the account's display name, the
 * automation, or the service. An id is never a name: what cannot be named is `null`, and the
 * text then says how the lock was opened, or that it is not known.
 */
import { CORE_BLOCK_ADDON_PREFIX, type TransitionActor } from '@dominevo/types'
import type { NcLockCommandBy } from '../../notification-center/lock-opener.js'

export interface LockCommandNamePorts {
  /** Account id to the name shown for it. */
  readonly accountNames: () => Promise<ReadonlyMap<string, string>>
  readonly addonNames: () => Promise<ReadonlyMap<string, string>>
  readonly actionNames: () => Promise<ReadonlyMap<string, string>>
  /** Block id (an automation) to its name. */
  readonly blockNames: () => Promise<ReadonlyMap<string, string>>
}

function named(name: string | undefined): NcLockCommandBy | null {
  const text = name?.trim() ?? ''
  return text === '' ? null : { kind: 'named', name: text }
}

/** The name an actor came with, unless it is the id standing in for a missing one. */
function notTheId(name: string | undefined, id: string): string | undefined {
  return name?.trim() === id ? undefined : name
}

const AN_AUTOMATION: NcLockCommandBy = { kind: 'automation' }

/** A failed read is a missing name, never a missing notification. */
async function lookUp(
  read: () => Promise<ReadonlyMap<string, string>>,
  id: string,
): Promise<string | undefined> {
  return (await read().catch((): ReadonlyMap<string, string> => new Map())).get(id)
}

export async function lockCommandBy(
  actor: TransitionActor,
  ports: LockCommandNamePorts,
): Promise<NcLockCommandBy | null> {
  switch (actor.kind) {
    case 'user':
      return named(
        (await lookUp(ports.accountNames, actor.userId)) ?? notTheId(actor.username, actor.userId),
      )
    case 'action': {
      const byAction = named(await lookUp(ports.actionNames, actor.actionId))
      if (byAction !== null) return byAction
      if (actor.automationId === undefined) return AN_AUTOMATION
      return named(await lookUp(ports.blockNames, actor.automationId)) ?? AN_AUTOMATION
    }
    case 'addon': {
      if (actor.addonId.startsWith(CORE_BLOCK_ADDON_PREFIX)) {
        const blockId = actor.addonId.slice(CORE_BLOCK_ADDON_PREFIX.length)
        return named(await lookUp(ports.blockNames, blockId)) ?? AN_AUTOMATION
      }
      return (
        named(notTheId(actor.onBehalf?.principalName, actor.onBehalf?.principalId ?? '')) ??
        named(await lookUp(ports.addonNames, actor.addonId))
      )
    }
    case 'scheduler':
      return AN_AUTOMATION
    case 'composition':
    case 'node':
    case 'device':
      return null
  }
}
