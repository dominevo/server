/**
 * /integrations: `?tab=integrations` (default, the catalog of integrations and their devices)
 * and `?tab=services` (what this hub talks to: exporters, email, brokers and calendar sources,
 * one kind per `?section=`).
 */
import { Plug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminPage } from '../components/AdminPage'
import { AdminTabStrip, useAdminTabState, type AdminTab } from '../components/AdminTabs'
import { INTEGRATION_HUB_OWNED_PARAMS, INTEGRATION_HUB_PAGES } from '../lib/integration-hub-url'
import { IntegrationsCatalogPage } from './IntegrationsCatalog'
import { ServicesPage } from './system/Integrations'

export const INTEGRATIONS_TAB_CATALOG = 'integrations'

export function IntegrationsPage() {
  const { t } = useTranslation()
  const tabs: readonly AdminTab[] = [
    {
      id: INTEGRATIONS_TAB_CATALOG,
      label: t('nav.integrations', 'Integrations'),
      content: null,
    },
    {
      id: INTEGRATION_HUB_PAGES.connectivity.tab,
      label: t('integrations.tabServices', 'Services'),
      content: null,
      ownedParams: INTEGRATION_HUB_OWNED_PARAMS,
    },
  ]
  const state = useAdminTabState(tabs, INTEGRATIONS_TAB_CATALOG)
  const nav = <AdminTabStrip tabs={tabs} state={state} />

  if (state.activeId === INTEGRATION_HUB_PAGES.connectivity.tab) {
    return (
      <AdminPage icon={Plug} title={t('nav.integrations', 'Integrations')} nav={nav}>
        <ServicesPage />
      </AdminPage>
    )
  }
  return <IntegrationsCatalogPage nav={nav} />
}
