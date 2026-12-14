/**
 * System → Settings — the installation's own settings (General), plus Places and Areas as
 * tabs (`?tab=`, General by default). Capabilities, the API explorer, Logs and Terminal are
 * the tabs of Diagnostics (`pages/system/Diagnostics.tsx`).
 */
import { Map as MapIcon, MapPin, Settings as SettingsIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../../components/AdminPage'
import { AdminTabs, type AdminTab } from '../../components/AdminTabs'
import { navChromeForPath } from '../../lib/nav-items'
import { SYSTEM_PAGE_PATH, type SettingsTab } from '../../lib/system-page-url'
import { AreasPage } from '../Areas'
import { PlacesPage } from './Places'
import { SettingsPage } from './Settings'

export function SystemPage() {
  const { t } = useTranslation()
  const chrome = navChromeForPath(SYSTEM_PAGE_PATH, { t, isAdmin: true }) ?? {
    icon: SettingsIcon,
    title: t('system.systemNav', 'System'),
  }
  const tabs: readonly AdminTab[] = [
    {
      id: 'general' satisfies SettingsTab,
      label: t('system.tabGeneral', 'General'),
      icon: SettingsIcon,
      content: <SettingsPage />,
    },
    {
      id: 'places' satisfies SettingsTab,
      label: t('nav.places', 'Places'),
      icon: MapIcon,
      content: <PlacesPage embedded />,
    },
    {
      id: 'areas' satisfies SettingsTab,
      label: t('nav.locations', 'Areas'),
      icon: MapPin,
      content: <AreasPage embedded />,
      ownedParams: ['area'],
    },
  ]

  return (
    <AdminPage icon={chrome.icon} title={chrome.title}>
      <AdminTabs tabs={tabs} defaultTab="general" />
    </AdminPage>
  )
}
