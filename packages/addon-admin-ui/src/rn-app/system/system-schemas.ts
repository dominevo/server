/**
 * system-schemas — the System section's own declaration of the hub answers it reads, and their parsers,
 * pure. Each parser keeps only what a screen shows. No answer here carries a secret: a session row has
 * no token, a user row has no password hash, and nothing the parsers drop is kept "just in case".
 */
import { bool, isRecord, listOf, num, str, strings, type Parser } from '../shared/parse.js'
import { addonIconAssetOf } from '../shared/addon-icons-model.js'

// --- addons --------------------------------------------------------------------------------------

/** The runner that hosts an addon, as `addons.list` reports it. */
export interface AddonProcess {
  readonly mode: string
  readonly state: string
  readonly pid: number | null
  /** Why the runner is refused, in the addon's own words. */
  readonly reason: string | null
}

/** One row of `addons.list`: an addon entry of an installed package. */
export interface InstalledAddon {
  readonly id: string
  readonly name: string
  readonly description: string | null
  readonly packageName: string
  readonly packageVersion: string
  /** The package must stay installed: no screen offers to remove it. */
  readonly isProtected: boolean
  /** `null`: the hub reported no runner for it. */
  readonly process: AddonProcess | null
  /** The icon ASSET path the addon declares, or `null`: no logo is asked for without one. */
  readonly iconAsset: string | null
  /** `pending`, `healthy`, `failed`; `null` when the hub does not track it. */
  readonly healthPhase: string | null
  readonly lastError: string | null
}

function parseProcess(raw: unknown): AddonProcess | null {
  if (!isRecord(raw)) return null
  const mode = str(raw.mode)
  const state = str(raw.state)
  if (mode === null || state === null) return null
  return { mode, state, pid: num(raw.pid), reason: str(raw.reason) }
}

function parseInstalledAddon(raw: unknown): InstalledAddon | null {
  if (!isRecord(raw) || !isRecord(raw.manifest)) return null
  const manifest = raw.manifest
  const id = str(manifest.id)
  const packageName = str(manifest.packageName)
  const packageVersion = str(manifest.packageVersion)
  if (id === null || packageName === null || packageVersion === null) return null
  const health = isRecord(raw.health) ? raw.health : null
  const lastError = health !== null && isRecord(health.lastError) ? health.lastError : null
  return {
    id,
    name: str(manifest.name) ?? str(manifest.packageDisplayName) ?? id,
    description: str(manifest.description),
    packageName,
    packageVersion,
    isProtected: manifest.protected === true,
    process: parseProcess(raw.process),
    iconAsset: addonIconAssetOf(raw),
    healthPhase: health === null ? null : str(health.phase),
    lastError: lastError === null ? null : str(lastError.message),
  }
}

export const parseInstalledAddons: Parser<readonly InstalledAddon[]> = listOf(parseInstalledAddon)

/** One node's copy of an addon, from `nodes.clusterAddonStatus`. */
export interface AddonDeployment {
  readonly nodeId: string
  readonly nodeName: string
  readonly version: string
  readonly status: string
  /** The node runs the hub's version of the addon. */
  readonly synced: boolean
}
export interface AddonPlacement {
  readonly hubVersion: string
  readonly nodes: readonly AddonDeployment[]
}
/** Keyed by addon id. An addon that is absent runs on the hub only. */
export type ClusterAddonStatus = Readonly<Record<string, AddonPlacement>>

function parseDeployment(raw: unknown): AddonDeployment | null {
  if (!isRecord(raw)) return null
  const nodeId = str(raw.nodeId)
  const nodeName = str(raw.name)
  const version = str(raw.version)
  const status = str(raw.status)
  const synced = bool(raw.synced)
  if (nodeId === null || nodeName === null || version === null) return null
  if (status === null || synced === null) return null
  return { nodeId, nodeName, version, status, synced }
}

export const parseClusterAddonStatus: Parser<ClusterAddonStatus> = (raw) => {
  if (!isRecord(raw)) return null
  const out: Record<string, AddonPlacement> = {}
  for (const [addonId, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) return null
    const hubVersion = str(entry.hubVersion)
    const nodes = listOf(parseDeployment)(entry.nodes)
    if (hubVersion === null || nodes === null) return null
    out[addonId] = { hubVersion, nodes }
  }
  return out
}

/** One entry of `addonSettings.listSettingsIndex`, reduced to which form it belongs to. */
export interface SettingsIndexEntry {
  readonly addonId: string
  readonly cap: string
  readonly scope: string
}

function parseSettingsIndexEntry(raw: unknown): SettingsIndexEntry | null {
  if (!isRecord(raw)) return null
  const addonId = str(raw.addonId)
  const cap = str(raw.cap)
  const scope = str(raw.scope)
  return addonId === null || cap === null || scope === null ? null : { addonId, cap, scope }
}

export const parseSettingsIndex: Parser<readonly SettingsIndexEntry[]> = (raw) =>
  isRecord(raw) ? listOf(parseSettingsIndexEntry)(raw.entries) : null

/** What `addons.updatePackage` answered. The hub reports a refused update as an answer, not as a throw. */
export interface AddonActionResult {
  readonly success: boolean
  readonly error: string | null
}

/** An answer without a `success` flag is a success: only an explicit `false` is a refusal. */
export function parseAddonActionResult(raw: unknown): AddonActionResult {
  if (!isRecord(raw)) return { success: true, error: null }
  return { success: raw.success !== false, error: str(raw.error) }
}

// --- logs ----------------------------------------------------------------------------------------

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const
export type SystemLogLevel = (typeof LOG_LEVELS)[number]

export function isLogLevel(value: unknown): value is SystemLogLevel {
  return LOG_LEVELS.some((level) => level === value)
}

/** One line of `logs.query`. */
export interface LogEntry {
  /** `null` from a source that does not number its lines. */
  readonly id: string | null
  readonly timestamp: string
  readonly level: SystemLogLevel
  readonly scope: string | null
  readonly message: string
  readonly addonId: string | null
  readonly deviceId: number | null
}
/** One page of `logs.query`, newest first. */
export interface LogPage {
  readonly entries: readonly LogEntry[]
  /** The source that answered: a log destination, or `ring` for the hub's own memory. */
  readonly source: string
  /** `true`: the source holds nothing older than this page. */
  readonly done: boolean
}

function parseLogEntry(raw: unknown): LogEntry | null {
  if (!isRecord(raw)) return null
  const timestamp = str(raw.timestamp)
  const message = str(raw.message)
  if (timestamp === null || message === null) return null
  const tags = isRecord(raw.tags) ? raw.tags : {}
  return {
    id: str(raw.id),
    timestamp,
    // A level this app does not know is still a line: it reads as `info`, it is not dropped.
    level: isLogLevel(raw.level) ? raw.level : 'info',
    scope: str(raw.scope),
    message,
    addonId: str(tags.addonId),
    deviceId: num(tags.deviceId),
  }
}

export const parseLogPage: Parser<LogPage> = (raw) => {
  if (!isRecord(raw)) return null
  const entries = listOf(parseLogEntry)(raw.entries)
  const source = str(raw.source)
  const done = bool(raw.done)
  return entries === null || source === null || done === null ? null : { entries, source, done }
}

// --- access --------------------------------------------------------------------------------------

export type FeatureEffect = 'grant' | 'revoke'

/** One item of a person's grants, exactly as `userManagement.setUserAccess` takes it back. */
export type GrantItem =
  | { readonly kind: 'all-devices' }
  | { readonly kind: 'device'; readonly deviceId: number }
  | {
      readonly kind: 'feature'
      readonly featureId: string
      readonly effect: FeatureEffect
    }

function isEffect(value: unknown): value is FeatureEffect {
  return value === 'grant' || value === 'revoke'
}

function parseGrantItem(raw: unknown): GrantItem | null {
  if (!isRecord(raw)) return null
  if (raw.kind === 'all-devices') return { kind: 'all-devices' }
  if (raw.kind === 'device') {
    const deviceId = num(raw.deviceId)
    return deviceId === null ? null : { kind: 'device', deviceId }
  }
  if (raw.kind === 'feature') {
    const featureId = str(raw.featureId)
    return featureId === null || !isEffect(raw.effect)
      ? null
      : { kind: 'feature', featureId, effect: raw.effect }
  }
  return null
}

/** One row of `userManagement.listUsers`. */
export interface UserSummary {
  readonly id: string
  readonly username: string
  readonly displayName: string | null
  readonly email: string | null
  readonly isAdmin: boolean
  /**
   * The person's grant items; `null` when the hub sent an item this app does not know. A write
   * replaces the whole list, so a list that cannot be read whole is never written back.
   */
  readonly grants: readonly GrantItem[] | null
  readonly totpEnabled: boolean
  /** `false`: the person signs in only through an identity provider. */
  readonly hasPassword: boolean
  readonly disabled: boolean
  /** The administrator that can always sign in with a password. */
  readonly breakGlass: boolean
  readonly createdAt: number | null
}

function grantsOf(scopes: unknown): readonly GrantItem[] | null {
  if (!Array.isArray(scopes)) return []
  for (const scope of scopes) {
    if (isRecord(scope) && scope.type === 'grants') {
      return scope.items === undefined ? [] : listOf(parseGrantItem)(scope.items)
    }
  }
  return []
}

function parseUser(raw: unknown): UserSummary | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const username = str(raw.username)
  if (id === null || username === null) return null
  return {
    id,
    username,
    displayName: str(raw.displayName),
    email: str(raw.email),
    isAdmin: raw.isAdmin === true,
    grants: grantsOf(raw.scopes),
    totpEnabled: raw.totpEnabled === true,
    hasPassword: raw.hasPassword !== false,
    disabled: raw.disabled === true,
    breakGlass: raw.breakGlass === true,
    createdAt: num(raw.createdAt),
  }
}

export const parseUsers: Parser<readonly UserSummary[]> = listOf(parseUser)

/** One row of `auth.listSessions`: a signed-in device or browser. */
export interface LoginSession {
  readonly id: string
  readonly userId: string
  readonly method: string
  readonly createdAt: number
  /** `null`: never used since it was created. */
  readonly lastUsedAt: number | null
  readonly expiresAt: number
  readonly client: string | null
  readonly ip: string | null
  /** The session this app is using. */
  readonly current: boolean
}

function parseSession(raw: unknown): LoginSession | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const userId = str(raw.userId)
  const method = str(raw.method)
  const createdAt = num(raw.createdAt)
  const expiresAt = num(raw.expiresAt)
  const current = bool(raw.current)
  if (id === null || userId === null || method === null) return null
  if (createdAt === null || expiresAt === null || current === null) return null
  return {
    id,
    userId,
    method,
    createdAt,
    lastUsedAt: num(raw.lastUsedAt),
    expiresAt,
    client: str(raw.lastUsedClient) ?? str(raw.client),
    ip: str(raw.lastUsedFrom) ?? str(raw.ip),
    current,
  }
}

export const parseSessions: Parser<readonly LoginSession[]> = listOf(parseSession)

/** One entry of `permissions.getCatalog`: a permission an addon declares, or the root of an app. */
export interface FeatureEntry {
  readonly id: string
  readonly kind: 'feature' | 'app-root'
  readonly app: string
  /** A key of the viewer's catalog, with the text to show when the viewer does not know it. */
  readonly labelKey: string
  readonly labelFallback: string
  /** A viewer holds it without anyone granting it. */
  readonly viewerDefault: boolean
}

function parseFeature(raw: unknown): FeatureEntry | null {
  if (!isRecord(raw) || !isRecord(raw.label)) return null
  const id = str(raw.id)
  const app = str(raw.app)
  const labelKey = str(raw.label.key)
  const labelFallback = str(raw.label.fallback)
  const kind = raw.kind === 'feature' || raw.kind === 'app-root' ? raw.kind : null
  if (id === null || app === null || kind === null) return null
  if (labelKey === null || labelFallback === null) return null
  return {
    id,
    kind,
    app,
    labelKey,
    labelFallback,
    viewerDefault: strings(raw.defaultRoles).includes('viewer'),
  }
}

export const parseFeatureCatalog: Parser<readonly FeatureEntry[]> = (raw) =>
  isRecord(raw) ? listOf(parseFeature)(raw.entries) : null

/** The viewer role's own overrides (`permissions.getRoleOverrides`), keyed by permission id. */
export type RoleOverrides = Readonly<Record<string, FeatureEffect>>

export const parseRoleOverrides: Parser<RoleOverrides> = (raw) => {
  if (!isRecord(raw) || !isRecord(raw.viewer)) return null
  const out: Record<string, FeatureEffect> = {}
  for (const [id, effect] of Object.entries(raw.viewer)) {
    if (!isEffect(effect)) return null
    out[id] = effect
  }
  return out
}
