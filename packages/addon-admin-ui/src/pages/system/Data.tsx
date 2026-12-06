/**
 * Data — Storage, Records, Backup, Secrets and Migrations under one SectionedPage (OSD template).
 */
import { Database } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminSectionedPage } from '../../components/AdminSectionedPage'

import { navChromeForPath } from '../../lib/nav-items'
import { DATA_PAGE_PATH } from '../../lib/system-page-url'
import { StoragePage } from './Storage'
import { BackupPage } from './Backup'
import { SecretsPage } from './Secrets'
import { DataRecordsSection } from './DataRecordsSection'
import { RetentionSection } from '../../components/retention/RetentionSection'
import { MigrationsSection } from '../../components/system/migrations/MigrationsSection'

export function DataPage() {
  const { t } = useTranslation()
  const chrome = navChromeForPath(DATA_PAGE_PATH, { t, isAdmin: true }) ?? {
    icon: Database,
    title: t('system.data', 'Data'),
  }

  return (
    <AdminSectionedPage
      icon={chrome.icon}
      title={chrome.title}
      defaultSection="storage"
      sectionsLabel={`${chrome.title} sections`}
      sections={[
        {
          id: 'storage',
          label: t('systemPage.data.storage', 'Storage'),
          content: <StoragePage />,
        },
        {
          id: 'records',
          label: t('systemPage.data.records', 'Records'),
          content: <DataRecordsSection />,
          ownedParams: ['view', 'recordsOwner', 'recordsKind', 'entryNew', 'entryEdit'],
        },
        {
          id: 'retention',
          label: t('systemPage.data.retention', 'Retention'),
          content: <RetentionSection />,
        },
        {
          id: 'backup',
          label: t('systemPage.data.backup', 'Backup'),
          content: <BackupPage />,
        },
        {
          id: 'secrets',
          label: t('systemPage.data.secrets', 'Secrets'),
          content: <SecretsPage />,
          ownedParams: ['secretsView'],
        },
        {
          id: 'migrations',
          label: t('systemPage.data.migrations', 'Migrations'),
          content: <MigrationsSection />,
          ownedParams: ['migration'],
        },
      ]}
    />
  )
}
