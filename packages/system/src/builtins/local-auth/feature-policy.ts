/**
 * FeaturePolicy (planning#921): the feature catalog and the viewer role's
 * overrides, held in memory (D49).
 *
 * - The catalog is the static `FEATURE_CATALOG` (addonId = the provider of the
 *   declaring cap) plus one app root per installed app, read from the
 *   `app-source` providers through `ctx.api`. A feature whose app is not
 *   installed is omitted.
 * - The role overrides live in the local-auth addon store under
 *   `featureRoleOverrides`. An unreadable store keeps the previous in-memory
 *   value and is never written back as `{}` (the display-palette rule).
 * - Fail closed: before the first good catalog refresh there are no app roots,
 *   so the resolver drops every viewer feature. A failed refresh keeps the
 *   previous state and logs.
 * - Refresh triggers (none is a timer, D3): boot, `setRoleOverrides`, the
 *   addon lifecycle events the owner subscribes to, and every `getCatalog`
 *   (events are telemetry and may be dropped, D8: an admin read reconciles).
 *   Refreshes coalesce.
 * - Every read through `ctx.api` or the store is bounded (`queryTimeoutMs`),
 *   so one hung call cannot wedge the refresh and, with it, the next admin read.
 */
import {
  FEATURE_CATALOG,
  RoleOverridesSchema,
  appRootId,
  resolveEffectiveFeatures,
  type AppDeclaration,
  type AppInfo,
  type FeatureCatalog,
  type FeatureCatalogDeclaration,
  type FeatureCatalogEntry,
  type IPermissionsProvider,
  type IScopedLogger,
  type RoleOverrides,
  type StoredKeyRead,
  type UserAccess,
} from '@dominevo/types'

/** Key inside the local-auth addon store. Not a settings-schema field. */
export const FEATURE_ROLE_OVERRIDES_STORE_KEY = 'featureRoleOverrides'

/** The slice of `ctx.api` the policy reads. */
export interface FeaturePolicyApi {
  readonly addons: {
    readonly listCapabilityProviders: {
      query(input: {
        capName: string
      }): Promise<readonly { readonly addonId: string; readonly isActive: boolean }[]>
    }
  }
  /** The `apps` aggregator: every `app-source` provider merged, filtered by the caller. */
  readonly apps: {
    readonly listApps: {
      query(input: { caller: AppsCatalogCaller }): Promise<readonly AppInfo[]>
    }
  }
}

/** The internal caller the catalog reads the aggregator as (no session, not a person). */
export interface AppsCatalogCaller {
  readonly userId: string
  readonly isAdmin: boolean
}

/** Identity of the catalog's own reads of the aggregator. */
const CATALOG_CALLER_ID = 'feature-policy-catalog'

/** The settings reads and the write the policy uses. */
export interface FeaturePolicySettings {
  readonly readAddonStoreKeyResult?: (key: string) => Promise<StoredKeyRead>
  readonly writeAddonStore: (patch: Record<string, unknown>) => Promise<unknown>
}

export interface FeaturePolicyDeps {
  readonly api: FeaturePolicyApi | undefined
  readonly settings: FeaturePolicySettings | undefined
  readonly logger: IScopedLogger
  /** Defaults to the generated `FEATURE_CATALOG`. */
  readonly staticFeatures?: readonly FeatureCatalogDeclaration[]
  /** Ceiling of ONE read through `ctx.api` or the store. Defaults to {@link QUERY_TIMEOUT_MS}. */
  readonly queryTimeoutMs?: number
}

/** One read may take this long before the refresh gives up on it and keeps the previous state. */
export const QUERY_TIMEOUT_MS = 10_000

/** A feature whose provider is not resolved yet carries no addon. */
const UNRESOLVED_ADDON = ''

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** `work`, or a rejection once `ms` have passed; the timer never outlives the race. */
function bounded<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not answer within ${ms} ms`)), ms)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

export class FeaturePolicy {
  private readonly staticFeatures: readonly FeatureCatalogDeclaration[]
  private current: FeatureCatalog
  private overrides: RoleOverrides = {}
  private running: Promise<void> | null = null
  private again = false
  private readonly queryTimeoutMs: number

  constructor(private readonly deps: FeaturePolicyDeps) {
    this.staticFeatures = deps.staticFeatures ?? FEATURE_CATALOG
    this.queryTimeoutMs = deps.queryTimeoutMs ?? QUERY_TIMEOUT_MS
    // No app roots yet: every viewer feature is gated off until the first refresh.
    this.current = this.staticFeatures.map((decl) => toFeatureEntry(decl, UNRESOLVED_ADDON))
  }

  catalog(): FeatureCatalog {
    return this.current
  }

  roleOverrides(): RoleOverrides {
    return this.overrides
  }

  /** What a person holds, from the in-memory state. Never reads a store. */
  effectiveFor(access: UserAccess): ReadonlySet<string> {
    return resolveEffectiveFeatures({
      catalog: this.current,
      roleOverrides: this.overrides,
      access,
    })
  }

  /** Re-read the catalog and the overrides. Never rejects; a failure keeps the old state. */
  refresh(): Promise<void> {
    if (this.running !== null) {
      this.again = true
      return this.running
    }
    const run = this.runUntilQuiet().finally(() => {
      this.running = null
    })
    this.running = run
    return run
  }

  /** Replace the viewer overrides: persisted first, then live. */
  async setRoleOverrides(next: RoleOverrides): Promise<void> {
    const settings = this.deps.settings
    if (settings === undefined) {
      this.deps.logger.warn('feature-policy: settings store cannot be written')
      throw new Error('feature-policy: settings store cannot be written')
    }
    const parsed = RoleOverridesSchema.parse(next)
    await settings.writeAddonStore({ [FEATURE_ROLE_OVERRIDES_STORE_KEY]: parsed })
    this.overrides = parsed
    await this.refresh()
  }

  private async runUntilQuiet(): Promise<void> {
    do {
      this.again = false
      await this.readCatalog()
      await this.readOverrides()
    } while (this.again)
  }

  private async readCatalog(): Promise<void> {
    const api = this.deps.api
    if (api === undefined) {
      this.deps.logger.warn('feature-policy: no api on this context, catalog not refreshed')
      return
    }
    try {
      this.current = await buildCatalog(
        api,
        this.staticFeatures,
        this.queryTimeoutMs,
        this.current,
        this.deps.logger,
      )
    } catch (err: unknown) {
      this.deps.logger.warn('feature-policy: catalog refresh failed, keeping the previous one', {
        meta: { error: errorText(err) },
      })
    }
  }

  private async readOverrides(): Promise<void> {
    const read = this.deps.settings?.readAddonStoreKeyResult
    if (read === undefined) {
      this.deps.logger.warn('feature-policy: role overrides cannot be read, keeping the previous')
      return
    }
    let result: StoredKeyRead
    try {
      result = await bounded(
        read.call(this.deps.settings, FEATURE_ROLE_OVERRIDES_STORE_KEY),
        this.queryTimeoutMs,
        'feature-policy: role overrides read',
      )
    } catch (err: unknown) {
      this.deps.logger.warn('feature-policy: role overrides read threw, keeping the previous', {
        meta: { error: errorText(err) },
      })
      return
    }
    if (result.kind === 'unreadable') {
      this.deps.logger.warn('feature-policy: role overrides unreadable, keeping the previous', {
        meta: { error: result.error ?? result.reason },
      })
      return
    }
    if (result.kind === 'absent') {
      this.overrides = {}
      return
    }
    const parsed = RoleOverridesSchema.safeParse(result.value)
    if (!parsed.success) {
      this.deps.logger.warn('feature-policy: stored role overrides are not usable, keeping prior', {
        meta: { error: parsed.error.message },
      })
      return
    }
    this.overrides = parsed.data
  }
}

function toFeatureEntry(decl: FeatureCatalogDeclaration, addonId: string): FeatureCatalogEntry {
  const { capName: _capName, ...declaration } = decl
  return { ...declaration, kind: 'feature', addonId }
}

/** The declaration's own rule for a non-admin: not `adminOnly`, and `roles` (when set) names `user`. */
function offeredToViewers(app: AppDeclaration): boolean {
  if (app.adminOnly) return false
  return app.roles === undefined || app.roles.includes('user')
}

function toRootEntry(app: AppDeclaration, addonId: string): FeatureCatalogEntry {
  return {
    id: appRootId(app.id),
    app: app.id,
    label: app.label,
    defaultRoles: offeredToViewers(app) ? ['admin', 'viewer'] : ['admin'],
    kind: 'app-root',
    addonId,
  }
}

/** The addon serving a cap: the active provider, else the first one. */
async function providerAddon(
  api: FeaturePolicyApi,
  capName: string,
  timeoutMs: number,
): Promise<string | null> {
  const providers = await bounded(
    api.addons.listCapabilityProviders.query({ capName }),
    timeoutMs,
    `feature-policy: providers of ${capName}`,
  )
  const chosen = providers.find((p) => p.isActive) ?? providers[0]
  return chosen?.addonId ?? null
}

async function buildCatalog(
  api: FeaturePolicyApi,
  staticFeatures: readonly FeatureCatalogDeclaration[],
  timeoutMs: number,
  previous: FeatureCatalog,
  logger: IScopedLogger,
): Promise<FeatureCatalog> {
  // The aggregator filters by caller: an admin misses a `roles: ['user']` app and a
  // non-admin misses an `adminOnly` one, so the catalog asks as both and unions them.
  const asks: readonly AppsCatalogCaller[] = [
    { userId: CATALOG_CALLER_ID, isAdmin: true },
    { userId: CATALOG_CALLER_ID, isAdmin: false },
  ]
  const answers = await Promise.all(
    asks.map((caller) =>
      bounded(api.apps.listApps.query({ caller }), timeoutMs, 'feature-policy: apps'),
    ),
  )
  const roots = new Map<string, FeatureCatalogEntry>()
  for (const { addonId, app } of answers.flat()) {
    const id = appRootId(app.id)
    if (!roots.has(id)) roots.set(id, toRootEntry(app, addonId))
  }
  // The aggregator serves a slow or failed source from its last snapshot or skips it, so
  // an app-source that is still registered but absent from the answer keeps its previous roots.
  const sources = await bounded(
    api.addons.listCapabilityProviders.query({ capName: 'app-source' }),
    timeoutMs,
    'feature-policy: app-source providers',
  )
  const registered = new Set(sources.map((source) => source.addonId))
  const warned = new Set<string>()
  for (const entry of previous) {
    if (entry.kind !== 'app-root' || roots.has(entry.id) || !registered.has(entry.addonId)) continue
    roots.set(entry.id, entry)
    if (!warned.has(entry.addonId)) {
      warned.add(entry.addonId)
      logger.warn('feature-policy: app-source answered no apps, keeping its previous roots', {
        meta: { addonId: entry.addonId },
      })
    }
  }
  const appIds = new Set([...roots.values()].map((root) => root.app))

  const capAddons = new Map<string, string | null>()
  const features: FeatureCatalogEntry[] = []
  for (const decl of staticFeatures) {
    if (!appIds.has(decl.app)) continue
    if (!capAddons.has(decl.capName)) {
      capAddons.set(decl.capName, await providerAddon(api, decl.capName, timeoutMs))
    }
    const addonId = capAddons.get(decl.capName)
    if (addonId === null || addonId === undefined) continue
    features.push(toFeatureEntry(decl, addonId))
  }
  return [...roots.values(), ...features]
}

/**
 * The `permissions` cap over a policy. `getCatalog` reconciles first: addon
 * lifecycle events are telemetry and may be dropped (D8), so an admin read
 * re-reads the apps instead of trusting the last event it happened to get.
 */
export function permissionsProviderOf(policy: FeaturePolicy): IPermissionsProvider {
  return {
    getCatalog: async () => {
      await policy.refresh()
      return { entries: policy.catalog() }
    },
    getRoleOverrides: async () => ({ viewer: policy.roleOverrides() }),
    setRoleOverrides: async (input) => {
      await policy.setRoleOverrides(input.viewer)
    },
  }
}
