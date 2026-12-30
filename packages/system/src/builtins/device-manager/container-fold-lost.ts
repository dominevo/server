/**
 * What goes with the child when the device takes its place (planning#1462): the things that name it and
 * whose owner has no way to move them, and what is the child's own. The preview names each; nothing
 * here moves or deletes anything.
 *
 * An owner may refuse to move on purpose: a widget moved onto another device would open that device
 * to everybody the dashboard is shared with, and the access of a person to a part is not an access to
 * the whole device.
 */
import type {
  ContainerFoldReport,
  DeviceFormThing,
  DeviceRepointReport,
  DeviceUse,
} from '@dominevo/types'
import type { ChildRow } from './container-child.js'
import type { ContainerFoldDeps } from './container-fold-refusals.js'
import type { PersistedDeviceMeta } from './device-meta-types.js'
import { DEVICE_MANAGER_REPOINT_OWNER } from './device-repoint.js'

export interface LostWithChildInput {
  readonly child: ChildRow
  readonly parent: PersistedDeviceMeta
  /** What names the parent already. */
  readonly parentUse: DeviceUse
  /** The dry run of the re-point: who can move what it holds. */
  readonly preview: DeviceRepointReport
}

/** The tags, the name in templates and the display overrides of the child; its icon is carried. */
function ownThings(child: PersistedDeviceMeta, parent: PersistedDeviceMeta): DeviceFormThing[] {
  const own = (kind: string, refId: string, label: string): DeviceFormThing => ({
    kind,
    owner: DEVICE_MANAGER_REPOINT_OWNER,
    refId,
    label,
  })
  const { icon: _carried, ...overrides } = child.display ?? {}
  return [
    ...(child.tags ?? [])
      .filter((tag) => !(parent.tags ?? []).includes(tag))
      .map((tag) => own('tag', tag, tag)),
    ...(child.alias === undefined ? [] : [own('alias', child.alias, child.alias)]),
    ...(Object.keys(overrides).length === 0 ? [] : [own('display', 'display', child.name)]),
  ]
}

export async function lostWithChild(
  deps: ContainerFoldDeps,
  { child, parent, parentUse, preview }: LostWithChildInput,
): Promise<Pick<ContainerFoldReport, 'lost' | 'unread'>> {
  const use = await deps.usedBy(child.id)
  const named = new Set(use.providers.filter((p) => p.read === 'ok').map((p) => p.addonId))
  const cannotMove = new Set(
    preview.providers.filter((p) => p.read === 'not-implemented').map((p) => p.addonId),
  )
  const lost = use.references
    .filter((ref) => cannotMove.has(ref.owner))
    // Who was given the device itself as well loses nothing.
    .filter(
      (ref) =>
        ref.kind !== 'access' ||
        !parentUse.references.some(
          (has) => has.kind === 'access' && has.owner === ref.owner && has.refId === ref.refId,
        ),
    )
    .map(({ kind, owner, refId, label }) => ({ kind, owner, refId, label }))
  return {
    lost: [...lost, ...ownThings(child.meta, parent)],
    unread: preview.providers
      .filter((p) => p.read === 'failed' || (p.read === 'not-implemented' && !named.has(p.addonId)))
      .map((p) => p.addonId),
  }
}
