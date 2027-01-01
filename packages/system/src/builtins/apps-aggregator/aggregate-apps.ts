import type {
  AppDeclaration,
  AppEntry,
  AppInfo,
  AppNavSection,
  IAppSourceProvider,
} from '@dominevo/types'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'

/** Per-source ceiling: one dead provider must not stall the shell's app list. */
export const APPS_PER_SOURCE_TIMEOUT_MS = 2_500

export interface AppsCaller {
  readonly isAdmin: boolean
  /**
   * The hub-resolved effective feature ids of a person. When set, a non-admin
   * sees an app iff its `app:<id>` root is in it; unset (a token, no person)
   * keeps the declaration's own `adminOnly` / `roles` rule.
   */
  readonly features?: readonly string[]
}

export interface AppsLogger {
  warn(message: string, context?: { readonly meta?: Readonly<Record<string, unknown>> }): void
}

/** What the hub's roster says of the package that owns an addon. */
export interface AppOwningPackage {
  readonly name?: string | undefined
  readonly version?: string | undefined
}

export type AppSourceEntry = IAppSourceProvider & { readonly id: string }

/** The registry read the app sources come from. */
export interface AppSourceRegistry {
  getCollectionEntries<T = unknown>(
    capability: string,
  ): readonly (readonly [string, T])[] | undefined
}

/**
 * Every `app-source` provider with the id of the addon that registered it, read from the registry
 * key. The provider object is no source for it: one that runs in the hub process carries no `id`.
 * A key of another node reads `<addonId>@<nodeId>`; the apps carry the bare addon id.
 */
export function appSourcesOf(registry: AppSourceRegistry | null | undefined): AppSourceEntry[] {
  const entries = registry?.getCollectionEntries<IAppSourceProvider>('app-source') ?? []
  return entries.map(([registryKey, source]) => {
    const at = registryKey.indexOf('@')
    return {
      id: at === -1 ? registryKey : registryKey.slice(0, at),
      listApps: () => source.listApps(),
    }
  })
}

function offeredTo(app: AppDeclaration, caller: AppsCaller): boolean {
  if (app.adminOnly && !caller.isAdmin) return false
  if (app.requiresFeature !== undefined && !caller.isAdmin) {
    if (caller.features === undefined || !caller.features.includes(app.requiresFeature))
      return false
  }
  if (!caller.isAdmin && caller.features !== undefined) {
    return caller.features.includes(`app:${app.id}`)
  }
  if (app.roles !== undefined && !app.roles.includes(caller.isAdmin ? 'admin' : 'user')) {
    return false
  }
  return true
}

function visibleNav(nav: readonly AppNavSection[], caller: AppsCaller): AppNavSection[] {
  return nav.map((section) => ({
    ...section,
    items: section.items.filter((item) => caller.isAdmin || item.adminOnly !== true),
  }))
}

/** One declaration as the shell receives it, before anything the hub reads of its files. */
function infoOf(
  addonId: string,
  app: AppDeclaration,
  owner: AppOwningPackage | undefined,
): AppInfo {
  return {
    addonId,
    ...(owner?.version !== undefined ? { addonVersion: owner.version } : {}),
    ...(owner?.name !== undefined ? { packageName: owner.name } : {}),
    app,
  }
}

/** Nothing upstream checks a declaration: `entry` may be missing whatever its type says. */
function entryRank(entry: AppEntry | undefined): number {
  if (entry === undefined || entry === null) return 3
  if (entry.kind !== 'rn-plugin') return 1
  return 'native' in entry ? 0 : 2
}

/**
 * Which declaration of one app id the list keeps when two addons declare it: a hub-served bundle
 * (`rn-plugin`) over any other entry, then the lower addon id. Never the load order. A bundle with
 * only a beta comes after the entries everybody can open, and a declaration without an entry last.
 */
function prefers(candidate: AppInfo, kept: AppInfo): boolean {
  const [rank, keptRank] = [entryRank(candidate.app.entry), entryRank(kept.app.entry)]
  if (rank !== keptRank) return rank < keptRank
  return candidate.addonId < kept.addonId
}

/** Ordered apps first, ascending; an app with no `order` goes after them. */
function compareOrder(a: number | undefined, b: number | undefined): number {
  if (a === undefined) return b === undefined ? 0 : 1
  if (b === undefined) return -1
  return a - b
}

/**
 * Merge every `app-source` provider into the caller's list (D1096): stamp the
 * provider id, drop what the caller's role may not see, order by `order`.
 * A provider that fails or times out is logged with its reason and answered
 * from its last good snapshot (`lastGood`, owned by the caller) or skipped when
 * it has none. The same app reported by several nodes (a collection registers
 * one provider per node) is listed once, the first provider winning: the hub-local one
 * precedes remote ones. An app id two ADDONS declare is listed once too, by a fixed preference
 * (`prefers`), never by load order. `packageOf` stamps the
 * owning package's name and version next to the id; an addon it cannot place carries neither.
 * `onDeclared` is handed every declaration of every addon, whoever asks, once per addon and app.
 */
export async function aggregateApps(
  sources: readonly AppSourceEntry[],
  caller: AppsCaller,
  logger: AppsLogger,
  lastGood: Map<string, readonly AppDeclaration[]> = new Map(),
  packageOf: (addonId: string) => AppOwningPackage | undefined = () => undefined,
  onDeclared?: (declared: readonly AppInfo[]) => void,
): Promise<readonly AppInfo[]> {
  const settled = await settleSourcesWithTimeout<AppDeclaration>(
    sources.map((source) => [source.id, () => Promise.resolve(source.listApps())] as const),
    APPS_PER_SOURCE_TIMEOUT_MS,
  )

  const byAppId = new Map<string, AppInfo>()
  const seen = new Set<string>()
  const declaredByKey = new Map<string, AppInfo>()
  const live = new Set<string>()
  for (const [sourceId, result] of settled) {
    live.add(sourceId)
    let declared: readonly AppDeclaration[] | undefined
    if (result.ok) {
      declared = result.value
      lastGood.set(sourceId, declared)
    } else {
      logger.warn('app-source provider failed', {
        meta: { sourceId, error: result.error.message },
      })
      declared = lastGood.get(sourceId)
      if (declared !== undefined) {
        logger.warn('app-source serving its last good snapshot', {
          meta: { sourceId, apps: declared.length },
        })
      }
    }
    for (const app of declared ?? []) {
      const key = `${sourceId}::${app.id}`
      const owner = packageOf(sourceId)
      if (!declaredByKey.has(key)) declaredByKey.set(key, infoOf(sourceId, app, owner))
      if (!offeredTo(app, caller)) continue
      if (seen.has(key)) continue
      seen.add(key)
      if (app.nav === undefined)
        logger.warn('app declared without nav', { meta: { sourceId, appId: app.id } })
      const info = infoOf(sourceId, { ...app, nav: visibleNav(app.nav ?? [], caller) }, owner)
      const kept = byAppId.get(app.id)
      if (kept === undefined || prefers(info, kept)) byAppId.set(app.id, info)
    }
  }

  for (const cachedId of lastGood.keys()) {
    if (!live.has(cachedId)) lastGood.delete(cachedId)
  }

  onDeclared?.([...declaredByKey.values()])

  // Stable: Array.prototype.sort keeps declaration order for equal keys.
  return [...byAppId.values()].sort((a, b) => compareOrder(a.app.order, b.app.order))
}
