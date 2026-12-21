/**
 * Who may read a notification's media in the hub store: the owners of the targets it goes to, the
 * owners of a group's members, and the rule's owner. One function, so the dispatcher (which knows
 * the one target it delivers to) and a producer (which knows the rule's whole target list) cannot
 * disagree. Nothing here widens to every signed-in caller: an empty answer means administrators
 * only (`mediaReadPolicy`).
 */
import type { IScopedLogger } from '@dominevo/types'

/** The slice of a target the readers are drawn from. */
export interface MediaReaderTarget {
  readonly id: string
  readonly ownerUserId?: string
  readonly memberIds?: readonly string[]
}

export interface MediaReadersDeps {
  /** One target by id, or null when the catalog does not know it. A throw is logged and skipped. */
  readonly resolveTarget: (targetId: string) => Promise<MediaReaderTarget | null>
  /** The rule's owner; undefined for a global rule. */
  readonly ruleOwnerOf: () => Promise<string | undefined>
  readonly logger: Pick<IScopedLogger, 'warn'>
  /** The camera the media is filed under, for the log tags. */
  readonly deviceId: number
  readonly ruleId: string
}

export async function collectMediaReaders(
  deps: MediaReadersDeps,
  targets: readonly MediaReaderTarget[],
): Promise<readonly string[]> {
  const tags = { deviceId: deps.deviceId }
  const readers: string[] = []
  for (const target of targets) {
    if (target.ownerUserId !== undefined) readers.push(target.ownerUserId)
    for (const memberId of target.memberIds ?? []) {
      try {
        const member = await deps.resolveTarget(memberId)
        if (member?.ownerUserId !== undefined) readers.push(member.ownerUserId)
      } catch (err) {
        deps.logger.warn('media readers: a group member could not be read', {
          tags,
          meta: { ruleId: deps.ruleId, groupId: target.id, targetId: memberId, error: String(err) },
        })
      }
    }
  }
  try {
    const owner = await deps.ruleOwnerOf()
    if (owner !== undefined) readers.push(owner)
  } catch (err) {
    deps.logger.warn('media readers: the rule owner could not be read', {
      tags,
      meta: { ruleId: deps.ruleId, error: String(err) },
    })
  }
  return readers
}

/**
 * The readers of a rule's media from its target ids. A target the catalog does not know costs its
 * owner a place on the list and is logged, never the publish.
 */
export async function collectMediaReadersOfTargetIds(
  deps: Omit<MediaReadersDeps, 'resolveTarget'> & {
    readonly listTargets: () => Promise<readonly MediaReaderTarget[]>
  },
  targetIds: readonly string[],
): Promise<readonly string[]> {
  const { listTargets, ...rest } = deps
  let catalog: readonly MediaReaderTarget[] = []
  try {
    catalog = await listTargets()
  } catch (err) {
    deps.logger.warn('media readers: the target catalog could not be read', {
      tags: { deviceId: deps.deviceId },
      meta: { ruleId: deps.ruleId, error: String(err) },
    })
  }
  const byId = new Map(catalog.map((t) => [t.id, t]))
  const resolveTarget = async (id: string): Promise<MediaReaderTarget | null> =>
    byId.get(id) ?? null
  const known: MediaReaderTarget[] = []
  for (const id of targetIds) {
    const target = byId.get(id)
    if (target !== undefined) known.push(target)
    else {
      deps.logger.warn('media readers: a rule target is not in the catalog', {
        tags: { deviceId: deps.deviceId },
        meta: { ruleId: deps.ruleId, targetId: id },
      })
    }
  }
  return collectMediaReaders({ ...rest, resolveTarget }, known)
}
