/**
 * Where a searchable setting lives in the admin UI: the surface registry behind the global
 * search's `setting` domain (planning#810).
 *
 * The index (`addonSettings.listSettingsIndex`) names a setting by (addon, cap, scope, section,
 * field); this maps it to the route that draws it:
 *   - the system-config form: Identity -> Authentication for the sign-in policy section, else
 *     System -> Settings;
 *   - a CLUSTER-scope schema: the page `cluster-settings-claims.ts` claims it for (Cluster ->
 *     Settings, Roles & nodes, History, Notifications, Nodes);
 *   - the `local-network` node settings: Network -> Local access;
 *   - everything else, and every claim without a route of its own (`addon-card`,
 *     `provider-page`): the addon's settings dialog on the Addons page (`fallback: true`).
 * Pure data and string building, no React.
 */
import type { SettingsIndexEntry } from '@dominevo/types'
import { CLUSTER_SETTINGS_CLAIMS, CLUSTER_SETTINGS_SURFACE_ROUTES } from './cluster-settings-claims'
import type { ClusterSettingsClaim } from './cluster-settings-claims'
import { SIGN_IN_POLICY_SECTION_ID } from './sign-in-policy-section'

/** The page a setting is drawn on; names the `search.settingsPage.*` label. */
export type SettingsPage =
  | 'system'
  | 'authentication'
  | 'local-access'
  | 'notifications'
  | 'history'
  | 'cluster'
  | 'cluster-roles'
  | 'nodes'
  | 'addons'

export interface SettingsSurface {
  readonly page: SettingsPage
  /** The route, with its own query (`?tab=`), before the deep-link params. */
  readonly path: string
  /** True when no feature page draws it: the addon's settings dialog stands in. */
  readonly fallback: boolean
}

const BOOTSTRAP_CAP = 'bootstrap'
const LOCAL_NETWORK_ADDON = 'local-network'

const PAGE_OF_CLUSTER_SURFACE: Readonly<Record<string, SettingsPage>> = {
  pipeline: 'cluster',
  'pipeline-roles': 'cluster-roles',
  history: 'history',
  notifications: 'notifications',
  nodes: 'nodes',
}

/** The Addons page opened on one addon (the page reads `?addon=`). */
export function addonSettingsPath(addonId: string): string {
  return `/system/addons?addon=${encodeURIComponent(addonId)}` // hub-path-ok: react-router path
}

/** The claim that draws this entry: a field claim first, then a section claim, then the whole cap. */
function claimFor(entry: SettingsIndexEntry): ClusterSettingsClaim | undefined {
  const own = CLUSTER_SETTINGS_CLAIMS.filter(
    (c) => c.addonId === entry.addonId && c.cap === entry.cap,
  )
  const fieldKey = entry.fieldKey
  const byField =
    fieldKey === undefined ? undefined : own.find((c) => c.fieldKeys?.includes(fieldKey) === true)
  return (
    byField ??
    own.find((c) => c.sectionIds?.includes(entry.sectionId) === true) ??
    own.find((c) => c.sectionIds === undefined && c.fieldKeys === undefined)
  )
}

export function resolveSettingsSurface(entry: SettingsIndexEntry): SettingsSurface {
  if (entry.cap === BOOTSTRAP_CAP) {
    return entry.sectionId === SIGN_IN_POLICY_SECTION_ID
      ? { page: 'authentication', path: '/system/authentication', fallback: false }
      : { page: 'system', path: '/system/settings', fallback: false }
  }
  if (entry.addonId === LOCAL_NETWORK_ADDON && entry.cap === LOCAL_NETWORK_ADDON) {
    return { page: 'local-access', path: '/system/network?tab=local-access', fallback: false }
  }
  if (entry.scope === 'cluster') {
    const claim = claimFor(entry)
    const route = claim === undefined ? undefined : CLUSTER_SETTINGS_SURFACE_ROUTES[claim.surface]
    const page = claim === undefined ? undefined : PAGE_OF_CLUSTER_SURFACE[claim.surface]
    if (route !== undefined && page !== undefined) return { page, path: route, fallback: false }
  }
  return { page: 'addons', path: addonSettingsPath(entry.addonId), fallback: true }
}

/** `path` with the deep-link params (`?section=` / `&field=`) added to its query. */
export function withSettingsTarget(
  path: string,
  sectionId: string,
  fieldKey: string | undefined,
): string {
  const [base = path, query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  params.set('section', sectionId)
  if (fieldKey !== undefined) params.set('field', fieldKey)
  return `${base}?${params.toString()}`
}
