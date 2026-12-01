import type { AddonPageDeclaration } from '@dominevo/types'

/**
 * The Matter network page, surfaced through the `addon-pages-source` cap. Mirrors the manifest
 * `dominevo.addons[].pages[]` entry — admin-ui's `AddonPageLoader` loads
 * `addon_matter_broker_page/page` from `/api/addon-pages/matter-broker/remoteEntry.js`.
 */
export const MATTER_PAGES: readonly AddonPageDeclaration[] = [
  {
    id: 'matter-network',
    label: 'Matter network',
    icon: 'network',
    path: '/addon/matter-network',
    remoteName: 'addon_matter_broker_page',
    bundle: 'remoteEntry.js',
    section: 'administration',
  },
]
