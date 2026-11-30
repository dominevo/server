/**
 * Everything the grid card, the table row and the detail window show about one
 * roster entry, computed once per render of the page. Pure: no React.
 */
import type { AddonTaskProgress } from '../components/addons/AddonsJobProgress'
import type { BlockedUpdate, ClusterAddonStatus } from '../components/addons/addon-types'
import {
  type AddonStatus,
  type NodeSyncCount,
  type RosterItem,
  type RosterSection,
  addonSourceBucket,
  isSystemAddon,
  rosterDescription,
  rosterInstallSource,
  rosterName,
  rosterPackageName,
  rosterSection,
  rosterStatus,
  rosterVersion,
  isOfflineEverywhere,
  rosterMembers,
  syncedNodeCount,
} from './addon-roster'

export interface AddonRowModel {
  readonly item: RosterItem
  readonly key: string
  readonly name: string
  readonly packageName: string
  readonly version: string
  readonly description: string | undefined
  /** The version an Update installs, when the node can take one. */
  readonly update: string | undefined
  /** An update a too-old server holds back. */
  readonly blocked: BlockedUpdate | undefined
  readonly status: AddonStatus
  readonly progress: AddonTaskProgress | null
  readonly nodes: NodeSyncCount | null
  readonly system: boolean
  readonly dev: boolean
  readonly section: RosterSection
  readonly clusterStatus: ClusterAddonStatus | undefined
}

export interface RowModelContext {
  readonly updateMap: ReadonlyMap<string, string>
  readonly blockedMap: ReadonlyMap<string, BlockedUpdate>
  readonly clusterStatus: Readonly<Record<string, ClusterAddonStatus>> | undefined
  readonly progressByPackage: ReadonlyMap<string, AddonTaskProgress>
  readonly isPackageBusy: (name: string) => boolean
  /** `null` while the integration types have not answered. */
  readonly integrationAddonIds: ReadonlySet<string> | null
}

export function buildRowModel(item: RosterItem, ctx: RowModelContext): AddonRowModel {
  const packageName = rosterPackageName(item)
  const update = ctx.updateMap.get(packageName)
  const blocked = ctx.blockedMap.get(packageName)
  const members = rosterMembers(item)
  // A bundle has no single cluster status: it is offline only when every member is, and the
  // per-node sync count is a single-addon notion.
  const clusterStatus = item.bundle ? undefined : ctx.clusterStatus?.[item.addon.manifest.id]
  const offline = members.every((member) =>
    isOfflineEverywhere(ctx.clusterStatus?.[member.manifest.id]),
  )
  return {
    item,
    key: item.key,
    name: rosterName(item),
    packageName,
    version: rosterVersion(item),
    description: rosterDescription(item),
    update,
    blocked,
    status: rosterStatus({
      item,
      update,
      updating: ctx.isPackageBusy(packageName),
      offline,
    }),
    progress: ctx.progressByPackage.get(packageName) ?? null,
    nodes: syncedNodeCount(clusterStatus),
    system: isSystemAddon(item),
    dev: addonSourceBucket(rosterInstallSource(item)) === 'dev',
    section: rosterSection({
      item,
      hasUpdateOffer: update !== undefined || blocked !== undefined,
      integrationAddonIds: ctx.integrationAddonIds,
    }),
    clusterStatus,
  }
}

export const SECTION_ORDER: readonly RosterSection[] = [
  'updates',
  'integrations',
  'services',
  'system',
]

export function groupBySection(
  rows: readonly AddonRowModel[],
): ReadonlyMap<RosterSection, readonly AddonRowModel[]> {
  const out = new Map<RosterSection, AddonRowModel[]>()
  for (const row of rows) {
    const list = out.get(row.section) ?? []
    list.push(row)
    out.set(row.section, list)
  }
  return out
}
