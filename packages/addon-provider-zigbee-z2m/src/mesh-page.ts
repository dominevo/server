import type { AddonPageDeclaration } from '@dominevo/types'

/**
 * The Zigbee network page, surfaced through the `addon-pages-source` cap. Mirrors the manifest
 * `dominevo.addons[].pages[]` entry — admin-ui's `AddonPageLoader` loads
 * `addon_provider_zigbee_z2m_page/page` from
 * `/api/addon-pages/provider-zigbee-z2m/remoteEntry.js`.
 */
export const Z2M_PAGES: readonly AddonPageDeclaration[] = [
  {
    id: 'zigbee-network',
    label: 'Zigbee network',
    icon: 'network',
    path: '/addon/zigbee-network',
    remoteName: 'addon_provider_zigbee_z2m_page',
    bundle: 'remoteEntry.js',
    section: 'administration',
  },
]
