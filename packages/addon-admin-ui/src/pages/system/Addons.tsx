/**
 * System → Addons: `?tab=installed` (default, the roster of installed addons) and
 * `?tab=settings` (the cluster-wide settings of each addon, one value for every node).
 */
import { Puzzle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../../components/AdminPage'
import { AdminTabStrip, useAdminTabState, type AdminTab } from '../../components/AdminTabs'
import { ADDON_SETTINGS_PARAM } from '../../lib/settings-surface'
import { AddonSettingsPage } from './AddonSettings'
import { AddonsInstalledPage } from './AddonsInstalled'

export const ADDONS_TAB_INSTALLED = 'installed'
export const ADDONS_TAB_SETTINGS = 'settings'

/** `?addon=` opens an addon's detail window on Installed and picks the addon on Settings. */
const ADDON_OWNED_PARAMS: readonly string[] = [ADDON_SETTINGS_PARAM]

export function AddonsPage() {
  const { t } = useTranslation()
  const tabs: readonly AdminTab[] = [
    {
      id: ADDONS_TAB_INSTALLED,
      label: t('system.addons.tabInstalled', 'Installed'),
      content: null,
      ownedParams: ADDON_OWNED_PARAMS,
    },
    {
      id: ADDONS_TAB_SETTINGS,
      label: t('system.addons.tabSettings', 'Settings'),
      content: null,
      ownedParams: ADDON_OWNED_PARAMS,
    },
  ]
  const state = useAdminTabState(tabs, ADDONS_TAB_INSTALLED)
  const nav = <AdminTabStrip tabs={tabs} state={state} />

  if (state.activeId === ADDONS_TAB_SETTINGS) {
    return (
      <AdminPage icon={Puzzle} nav={nav}>
        <AddonSettingsPage embedded />
      </AdminPage>
    )
  }
  return <AddonsInstalledPage nav={nav} />
}
