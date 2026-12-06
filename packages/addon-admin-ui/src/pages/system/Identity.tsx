/**
 * Identity & Access — Users / Permissions / Tokens & sessions / Certificates / Authentication.
 *
 * Shell is library `SectionedPage` (OSD template): sidebar title/icon + section
 * Tabs.
 * Create for Tokens lives on the page header (Notifications pattern).
 */
import { Button } from '@dominevo/ui-library'
import { Lock, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { AdminSectionedPage } from '../../components/AdminSectionedPage'

import { INTEGRATION_HUB_OWNED_PARAMS, INTEGRATION_HUB_PAGES } from '../../lib/integration-hub-url'
import { navChromeForPath } from '../../lib/nav-items'
import {
  ACCESS_CREATE_URL_KEYS,
  AccessPage,
  accessHeaderActions,
  useAccessHeaderCreate,
} from './Access'
import { AuthenticationPage } from './Authentication'
import { CertificatesPage } from './Certificates'
import { PermissionsPage } from './Permissions'
import { UsersPage } from './Users'
import i18n from '../../i18n/index'

/** The `?tab=` value of the Certificates section. */
export const CERTIFICATES_TAB = 'certificates'

function pairDeviceAction(onPair: () => void) {
  return (
    <Button size="sm" type="button" data-testid="certificates-pair-device" onClick={onPair}>
      <Smartphone className="h-3.5 w-3.5" aria-hidden />
      {i18n.t('systemPage.identity.pairADevice', 'Pair a device')}
    </Button>
  )
}

export function IdentityPage() {
  const { t } = useTranslation()
  const [searchParams] = useSearchParams()
  const create = useAccessHeaderCreate()
  const [pairOpen, setPairOpen] = useState(false)
  const chrome = navChromeForPath('/system/access', { t, isAdmin: true }) ?? {
    icon: Lock,
    title: t('system.identity', 'Identity & Access'),
  }

  const tab = searchParams.get('tab') ?? 'users'
  const integration = searchParams.get('integration')
  const headerActions =
    tab === INTEGRATION_HUB_PAGES.access.tab
      ? accessHeaderActions(integration, create.requestCreate)
      : tab === CERTIFICATES_TAB
        ? pairDeviceAction(() => setPairOpen(true))
        : undefined

  return (
    <AdminSectionedPage
      icon={chrome.icon}
      title={chrome.title}
      defaultSection="users"
      sectionsLabel={`${chrome.title} sections`}
      actions={headerActions}
      sections={[
        { id: 'users', label: t('systemPage.identity.users', 'Users'), content: <UsersPage /> },
        {
          id: 'permissions',
          label: t('systemPage.identity.permissions', 'Permissions'),
          content: <PermissionsPage />,
        },
        {
          id: INTEGRATION_HUB_PAGES.access.tab,
          label: t('systemPage.identity.tokensSessions', 'Tokens & sessions'),
          // The hub's params plus the create-dialog keys this tab also owns.
          ownedParams: INTEGRATION_HUB_OWNED_PARAMS.concat([
            ACCESS_CREATE_URL_KEYS.token,
            ACCESS_CREATE_URL_KEYS.scoped,
            ACCESS_CREATE_URL_KEYS.admin,
          ]),
          content: (
            <AccessPage
              createRequested={create.createRequested}
              onCreateConsumed={create.clearCreate}
            />
          ),
        },
        {
          id: CERTIFICATES_TAB,
          label: t('systemPage.identity.certificates', 'Certificates'),
          content: <CertificatesPage pairOpen={pairOpen} onPairClose={() => setPairOpen(false)} />,
        },
        {
          id: INTEGRATION_HUB_PAGES.authentication.tab,
          label: t('systemPage.identity.authentication', 'Authentication'),
          content: <AuthenticationPage />,
          ownedParams: INTEGRATION_HUB_OWNED_PARAMS,
        },
      ]}
    />
  )
}
