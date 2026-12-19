/**
 * The Intercom as an app in the shell drawer (`app-source`, D1096): the walkie plane's native screen
 * in the viewer. The walkie methods are role `baseline` with no feature, so the app declares no
 * `requiresFeature` and no `roles`; the viewer hides the entry on a device that cannot run it.
 */
import type { AppDeclaration, IAppSourceProvider } from '@dominevo/types'

export const INTERCOM_APP_ID = 'intercom'

/** Served by the hub at `/api/addon-assets/provider-personal-devices/<asset>` from the system package. */
const INTERCOM_ICON_ASSET = 'assets/provider-personal-devices/app-icon.svg'

export function buildIntercomApp(): AppDeclaration {
  return {
    id: INTERCOM_APP_ID,
    label: { key: 'server:apps.intercom', fallback: 'Intercom' },
    icon: { kind: 'image', asset: INTERCOM_ICON_ASSET },
    /** Drawer order: Viewer (10), Media (15), Intercom, Admin (20). */
    order: 18,
    entry: { kind: 'native', route: '/intercom' },
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

export function createIntercomAppSource(): IAppSourceProvider {
  return { listApps: async () => [buildIntercomApp()] }
}
