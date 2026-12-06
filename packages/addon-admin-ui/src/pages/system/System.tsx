/**
 * System — Settings. Capabilities, the API explorer, Logs, Jobs and Terminal are the tabs of
 * Diagnostics (`pages/system/Diagnostics.tsx`).
 */
import { Settings as SettingsIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../../components/AdminPage'

import { navChromeForPath } from '../../lib/nav-items'
import { SYSTEM_PAGE_PATH } from '../../lib/system-page-url'
import { SettingsPage } from './Settings'

export function SystemPage() {
  const { t } = useTranslation()
  const chrome = navChromeForPath(SYSTEM_PAGE_PATH, { t, isAdmin: true }) ?? {
    icon: SettingsIcon,
    title: t('system.systemNav', 'System'),
  }

  return (
    <AdminPage icon={chrome.icon} title={chrome.title}>
      <SettingsPage />
    </AdminPage>
  )
}
