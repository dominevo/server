/**
 * Network — Local access (LAN HTTP) + Addresses + Remote Access + Mesh + TURN + Diagnostics.
 *
 * Shell is library `SectionedPage` (OSD template): sidebar title/icon, then
 * section Tabs. Each section body is embedded (no second page chrome).
 * Integration tabs keep `?integration=` / `?section=` via `ownedParams`.
 */
import { STACK_GAP } from '@dominevo/ui-library'
import { Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AdminSectionedPage } from '../../components/AdminSectionedPage'

import { INTEGRATION_HUB_OWNED_PARAMS, INTEGRATION_HUB_PAGES } from '../../lib/integration-hub-url'
import { navChromeForPath } from '../../lib/nav-items'
import { TurnMissingNotice } from '../../components/network/TurnMissingNotice'
import { RemoteAccessPage } from './RemoteAccess'
import { TurnServersPage } from './TurnServers'
import { NetworkAddressesPage } from './NetworkAddresses'
import { EgressRoutesPage } from './EgressRoutes'
import { MeshNetworksPage } from './MeshNetworks'
import { LocalAccessPage } from './LocalAccess'
import { NetworkDiagnosticsPage } from './NetworkDiagnostics'

export function NetworkPage() {
  const { t } = useTranslation()
  const chrome = navChromeForPath('/system/network', { t, isAdmin: true }) ?? {
    icon: Globe,
    title: t('system.network', 'Network'),
  }

  return (
    <AdminSectionedPage
      icon={chrome.icon}
      title={chrome.title}
      defaultSection="addresses"
      sectionsLabel={`${chrome.title} sections`}
      sections={[
        {
          id: 'local-access',
          label: t('systemPage.network.localAccess', 'Local access'),
          content: <LocalAccessPage />,
        },
        {
          id: 'addresses',
          label: t('systemPage.network.networkAddresses', 'Network Addresses'),
          content: (
            <div className={STACK_GAP}>
              <TurnMissingNotice />
              <NetworkAddressesPage />
            </div>
          ),
        },
        {
          id: INTEGRATION_HUB_PAGES.remoteAccess.tab,
          label: t('systemPage.network.remoteAccess', 'Remote Access'),
          content: (
            <div className={STACK_GAP}>
              <TurnMissingNotice />
              <RemoteAccessPage />
            </div>
          ),
          ownedParams: INTEGRATION_HUB_OWNED_PARAMS,
        },
        {
          id: INTEGRATION_HUB_PAGES.mesh.tab,
          label: t('systemPage.network.meshNetworks', 'Mesh Networks'),
          content: <MeshNetworksPage />,
          ownedParams: INTEGRATION_HUB_OWNED_PARAMS,
        },
        {
          id: INTEGRATION_HUB_PAGES.turn.tab,
          label: t('systemPage.network.turnServers', 'TURN Servers'),
          content: (
            <div className={STACK_GAP}>
              <TurnMissingNotice withLink={false} />
              <TurnServersPage />
            </div>
          ),
          ownedParams: INTEGRATION_HUB_OWNED_PARAMS,
        },
        {
          id: 'egress-routes',
          label: t('systemPage.network.egressRoutes', 'Egress routes'),
          content: <EgressRoutesPage />,
        },
        {
          id: 'diagnostics',
          label: t('systemPage.network.diagnostics', 'Diagnostics'),
          content: <NetworkDiagnosticsPage />,
        },
      ]}
    />
  )
}
