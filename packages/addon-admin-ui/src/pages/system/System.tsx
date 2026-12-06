/**
 * System — Settings. Capabilities, the API explorer, Logs, Jobs and Terminal are the tabs of
 * Diagnostics (`pages/system/Diagnostics.tsx`).
 */
import { Settings as SettingsIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router-dom'
import { AdminPage } from '../../components/AdminPage'

import { navChromeForPath } from '../../lib/nav-items'
import { SYSTEM_PAGE_PATH, secretsTabHref } from '../../lib/system-page-url'
import { SettingsPage } from './Settings'

export function SystemPage() {
  const { t } = useTranslation()
  const chrome = navChromeForPath(SYSTEM_PAGE_PATH, { t, isAdmin: true }) ?? {
    icon: SettingsIcon,
    title: t('system.systemNav', 'System'),
  }

  const { search, hash } = useLocation()
  // `?tab=secrets` was this page's Secrets tab before it moved to Data.
  if (new URLSearchParams(search).get('tab') === 'secrets') {
    return <Navigate replace to={`${secretsTabHref(search)}${hash}`} />
  }

  return (
    <AdminPage icon={chrome.icon} title={chrome.title}>
      <SettingsPage />
    </AdminPage>
  )
}
