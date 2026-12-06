/**
 * System → Diagnostics — Logs, Jobs, Terminal, Capabilities and the API explorer, one page
 * with a `?tab=` strip. Each hosted page keeps its own parameters: `?view=` (Logs and
 * Terminal sub-views), `?node=` (Terminal), `?method=` (API explorer).
 */
import {
  Activity,
  Braces,
  ScrollText,
  SlidersHorizontal,
  Stethoscope,
  Terminal as TerminalIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../../components/AdminPage'
import { AdminTabs, type AdminTab } from '../../components/AdminTabs'
import { INTEGRATION_HUB_OWNED_PARAMS, INTEGRATION_HUB_PAGES } from '../../lib/integration-hub-url'
import { type DiagnosticsTab } from '../../lib/system-page-url'
import { ApiExplorerPage } from './ApiExplorer'
import { CapabilitiesPage } from './Capabilities'
import { JobsPage } from './Jobs'
import { EVENTS_CATEGORIES_PARAM } from './LogEvents'
import { LogsPage } from './Logs'
import { TerminalPage } from './Terminal'

export function DiagnosticsPage() {
  const { t } = useTranslation()
  const tabs: readonly AdminTab[] = [
    {
      id: INTEGRATION_HUB_PAGES.logging.tab satisfies DiagnosticsTab,
      label: t('system.logs', 'Logs'),
      icon: ScrollText,
      content: <LogsPage />,
      ownedParams: ['view', 'deviceId', EVENTS_CATEGORIES_PARAM, ...INTEGRATION_HUB_OWNED_PARAMS],
    },
    {
      id: 'jobs' satisfies DiagnosticsTab,
      label: t('nav.jobs', 'Jobs'),
      icon: Activity,
      content: <JobsPage />,
    },
    {
      id: 'terminal' satisfies DiagnosticsTab,
      label: t('system.terminal', 'Terminal'),
      icon: TerminalIcon,
      content: <TerminalPage />,
      ownedParams: ['view', 'node'],
    },
    {
      id: 'capabilities' satisfies DiagnosticsTab,
      label: t('system.system.capabilities', 'Capabilities'),
      icon: SlidersHorizontal,
      content: <CapabilitiesPage />,
    },
    {
      id: 'api-explorer' satisfies DiagnosticsTab,
      label: t('system.system.apiExplorer', 'API explorer'),
      icon: Braces,
      content: <ApiExplorerPage />,
      ownedParams: ['method'],
    },
  ]
  return (
    <AdminPage icon={Stethoscope} title={t('system.diagnostics', 'Diagnostics')}>
      <AdminTabs tabs={tabs} defaultTab="logs" />
    </AdminPage>
  )
}
