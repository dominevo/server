/**
 * Where a searchable setting lives in the admin UI: the surface registry behind the global
 * search's `setting` domain (planning#810).
 *
 * The index (`addonSettings.listSettingsIndex`) names a setting by (addon, cap, scope, section,
 * field); this maps it to the route that draws it:
 *   - the system-config form: Identity -> Authentication for the sign-in policy section, else
 *     System -> Settings;
 *   - the `local-network` settings, whatever their scope: Network -> Local access;
 *   - a CLUSTER-scope schema, claimed by a feature page or not: System -> Addon settings, which
 *     draws all of an addon's cluster settings (planning#897);
 *   - any other scope: the addon's dialog on the Addons page (`fallback: true`).
 * Pure data and string building, no React.
 */
import type { SettingsIndexEntry } from '@dominevo/types'
import { integrationHubHref } from './integration-hub-url'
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

/** System -> Addons -> Settings: one addon's cluster settings form, picked with `?addon=`. */
export const ADDON_SETTINGS_PATH = '/system/addons?tab=settings' // hub-path-ok: react-router path
export const ADDON_SETTINGS_PARAM = 'addon'

/** The Addons page opened on one addon (the page reads `?addon=`). */
export function addonDialogPath(addonId: string): string {
  return `/system/addons?addon=${encodeURIComponent(addonId)}` // hub-path-ok: react-router path
}

/** System -> Addons -> Settings on one addon. */
export function addonSettingsPath(addonId: string): string {
  return `${ADDON_SETTINGS_PATH}&${ADDON_SETTINGS_PARAM}=${encodeURIComponent(addonId)}`
}

export function resolveSettingsSurface(entry: SettingsIndexEntry): SettingsSurface {
  if (entry.cap === BOOTSTRAP_CAP) {
    return entry.sectionId === SIGN_IN_POLICY_SECTION_ID
      ? { page: 'authentication', path: integrationHubHref('authentication'), fallback: false }
      : { page: 'system', path: '/system/settings', fallback: false }
  }
  if (entry.addonId === LOCAL_NETWORK_ADDON && entry.cap === LOCAL_NETWORK_ADDON) {
    return { page: 'local-access', path: '/system/network?tab=local-access', fallback: false }
  }
  if (entry.scope === 'cluster') {
    return { page: 'addons', path: addonSettingsPath(entry.addonId), fallback: true }
  }
  return { page: 'addons', path: addonDialogPath(entry.addonId), fallback: true }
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
