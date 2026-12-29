/**
 * Moving back what a fold took (planning#1462): the references recorded on the parent return to the
 * child, and nothing else the parent holds. Used by the way back of an applied fold and by a fold
 * that was withdrawn after its re-point.
 */
import type {
  ContainerFoldRepointed,
  ContainerFoldRepointedReference,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceUse,
  RepointReferenceKey,
} from '@dominevo/types'
import { type ContainerFoldDeps, OWNER_FAILED, OWNER_NOT_READY } from './container-fold-refusals.js'
import { DEVICE_MANAGER_REPOINT_OWNER } from './device-repoint.js'

export interface MoveBackInput {
  readonly parentId: number
  /** The child: created again, or the id it HAD while it does not exist (a dry run). */
  readonly childId: number
  readonly moved: ContainerFoldRepointed
  readonly dryRun: boolean
  /** The identity the child will be created with, for a dry run before it exists. */
  readonly targetIdentity?: DeviceRepointInput['targetIdentity']
}

/** A recorded reference that does not move, and why. */
export interface ImmovableReference extends RepointReferenceKey {
  readonly label: string
  readonly detail: string
}

export interface MoveBackResult {
  readonly moves: readonly DeviceRepointedReference[]
  /** Refused by the owner: the reference stays on the parent. */
  readonly immovable: readonly ImmovableReference[]
  /** Owners that could not answer now, as refusals: their references are unknown, ask again. */
  readonly waiting: readonly string[]
}

/** What goes back: the child's own. A merged or shared reference is as much the parent's, so it stays. */
export function returnable(
  moved: ContainerFoldRepointed,
): readonly ContainerFoldRepointedReference[] {
  return moved.references.filter((ref) => ref.outcome !== 'merged' && ref.shared !== true)
}

const NOTHING: MoveBackResult = { moves: [], immovable: [], waiting: [] }

const TOO_OLD = 'its owner cannot move back a single reference: update that addon'

export async function moveBack(
  deps: ContainerFoldDeps,
  input: MoveBackInput,
): Promise<MoveBackResult> {
  const refs = returnable(input.moved)
  if (refs.length === 0) return NOTHING
  const installed = await deps.installedAddons()
  const report = await deps.repoint({
    fromDeviceId: input.parentId,
    toDeviceId: input.childId,
    dryRun: input.dryRun,
    only: {
      refs: refs.map(({ owner, kind, refId }) => ({ owner, kind, refId })),
      recordedFor: input.moved.childDeviceId,
    },
    ...(input.targetIdentity === undefined ? {} : { targetIdentity: input.targetIdentity }),
  })
  const waiting: string[] = []
  const immovable: ImmovableReference[] = report.references
    .filter((ref) => ref.outcome === 'cannot-repoint')
    .map(({ owner, kind, refId, label, detail }) => ({ owner, kind, refId, label, detail }))
  for (const owner of new Set(refs.map((ref) => ref.owner))) {
    const answer = report.providers.find((p) => p.addonId === owner)
    if (answer === undefined) {
      // An owner that is not installed any more took its references with it.
      if (installed.has(owner) || owner === DEVICE_MANAGER_REPOINT_OWNER) {
        waiting.push(
          `${OWNER_NOT_READY}:${owner}: it is installed but has not registered its device-removal-hook yet`,
        )
      }
      continue
    }
    if (answer.read === 'failed') {
      waiting.push(`${OWNER_FAILED}:${owner} could not answer: ${answer.error ?? 'it failed'}`)
    }
    if (answer.read === 'not-implemented') {
      for (const ref of refs.filter((r) => r.owner === owner)) {
        immovable.push({
          owner,
          kind: ref.kind,
          refId: ref.refId,
          label: ref.label,
          detail: TOO_OLD,
        })
      }
    }
  }
  return {
    moves: report.references.filter((ref) => ref.outcome !== 'cannot-repoint'),
    immovable,
    waiting,
  }
}

/** The owners among `owners` whose use of a device could not be read, as refusals. */
export function unreadUse(use: DeviceUse, owners: ReadonlySet<string>): readonly string[] {
  return use.providers
    .filter((p) => p.read === 'failed' && owners.has(p.addonId))
    .map((p) => `${OWNER_FAILED}:${p.addonId} could not answer: ${p.error ?? 'it failed'}`)
}
