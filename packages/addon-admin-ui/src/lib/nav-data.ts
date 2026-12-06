/**
 * The admin UI's built-in navigation as DATA — pure (no React, no icon
 * components), so the sidebar (`nav-items.ts`) and the `app-source` manifest the
 * addon publishes (`server/admin-app.ts`) are built from the very same table
 * and cannot drift (D1096). An icon is a lucide NAME here; `nav-items.ts` maps
 * it to the component.
 */
import type { AppNavSection } from '@dominevo/types'
import { SYSTEM_PAGE_PATH } from './system-page-url'

export type NavSectionKey = 'top' | 'cameras' | 'connections' | 'system'

export interface NavItemSpec {
  readonly labelKey: string
  /** English text, the fallback of the label in the manifest and in `t(key, fallback)`. */
  readonly fallback: string
  /** A lucide icon name (kebab-case). */
  readonly icon: string
  readonly path: string
  readonly adminOnly?: boolean
  readonly keywords?: readonly string[]
  /** Dropped when the admin UI is framed by the viewer (its own entry would nest it). */
  readonly hiddenWhenEmbedded?: boolean
}

export interface NavSectionSpec {
  readonly key: NavSectionKey
  readonly labelKey: string | null
  readonly fallback: string
  readonly items: readonly NavItemSpec[]
}

/**
 * The capability whose provider a built-in page needs, by path. The ONE place a
 * page declares what addon it depends on: the sidebar greys the entry and the
 * route shows a not-installed state from this, decided only on an answered
 * registry query. A page absent from the map has no addon dependency.
 */
export const PAGE_REQUIRED_CAPABILITY: Readonly<Record<string, string>> = {
  '/detection': 'pipeline-orchestrator',
  '/history': 'device-history',
  '/system/ai': 'llm',
}

export const NAV_SECTION_SPECS: readonly NavSectionSpec[] = [
  {
    key: 'top',
    labelKey: null,
    fallback: '',
    items: [
      { labelKey: 'nav.devices', fallback: 'Devices', icon: 'camera', path: '/devices' },
      {
        labelKey: 'nav.build',
        fallback: 'Automations',
        icon: 'workflow',
        path: '/automations',
        adminOnly: true,
      },
      {
        // Device, node and storage series side by side (D899).
        labelKey: 'nav.history',
        fallback: 'History',
        icon: 'line-chart',
        path: '/history',
        adminOnly: true,
        keywords: ['charts', 'graphs', 'energy', 'temperature', 'metrics', 'trends'],
      },
      {
        labelKey: 'nav.viewer',
        fallback: 'Viewer',
        icon: 'monitor',
        path: '/live',
        hiddenWhenEmbedded: true,
      },
    ],
  },
  {
    key: 'cameras',
    labelKey: 'nav.camerasSection',
    fallback: 'Cameras',
    items: [
      {
        labelKey: 'nav.library',
        fallback: 'Library',
        icon: 'library',
        path: '/library',
        adminOnly: true,
        // Former Detection nav labels + common aliases so search still finds
        // the unified page after the hard cut to a single Library entry.
        keywords: [
          'People',
          'Vehicles',
          'Events',
          'Scenes',
          'plates',
          'faces',
          'detection-intelligence',
        ],
      },
      {
        labelKey: 'nav.archive',
        fallback: 'Recordings',
        icon: 'archive',
        path: '/recordings',
        adminOnly: true,
        keywords: ['Archive', 'Archivio'],
      },
      {
        labelKey: 'nav.pipeline',
        fallback: 'Detection',
        icon: 'git-branch',
        path: '/detection',
        keywords: ['Pipeline'],
      },
    ],
  },
  {
    key: 'connections',
    labelKey: 'nav.connectionsSection',
    fallback: 'Connections',
    items: [
      {
        labelKey: 'nav.integrations',
        fallback: 'Integrations',
        icon: 'plug',
        path: '/integrations',
      },
      {
        labelKey: 'system.notifications',
        fallback: 'Notifications',
        icon: 'bell',
        path: '/notifications',
        adminOnly: true,
      },
      {
        labelKey: 'system.calendars',
        fallback: 'Calendars',
        icon: 'calendar',
        path: '/calendars',
        adminOnly: true,
      },
    ],
  },
  {
    key: 'system',
    labelKey: 'nav.systemSection',
    fallback: 'System',
    items: [
      {
        labelKey: 'nav.nodes',
        fallback: 'Nodes',
        icon: 'network',
        path: '/system/nodes',
        adminOnly: true,
      },
      {
        labelKey: 'nav.locations',
        fallback: 'Areas',
        icon: 'map-pin',
        path: '/system/areas',
        keywords: ['Locations', 'Posizioni'],
        adminOnly: true,
      },
      {
        labelKey: 'system.addons',
        fallback: 'Addons',
        icon: 'puzzle',
        path: '/system/addons',
        adminOnly: true,
      },
      {
        labelKey: 'system.addonSettings.title',
        fallback: 'Addon settings',
        icon: 'sliders-horizontal',
        path: '/system/addon-settings',
        adminOnly: true,
        keywords: ['addon', 'cluster', 'configuration', 'token'],
      },
      {
        labelKey: 'system.ai',
        fallback: 'AI',
        icon: 'sparkles',
        path: '/system/ai',
        adminOnly: true,
      },
      {
        labelKey: 'system.network',
        fallback: 'Network',
        icon: 'globe',
        path: '/system/network',
        adminOnly: true,
      },
      {
        labelKey: 'system.identity',
        fallback: 'Users & access',
        icon: 'lock',
        path: '/system/access',
        adminOnly: true,
        keywords: ['Identity & Access', 'Identità e accesso', 'Identity'],
      },
      {
        labelKey: 'system.data',
        fallback: 'Storage & backup',
        icon: 'database',
        path: '/system/storage',
        adminOnly: true,
        keywords: ['Data', 'Dati'],
      },
      {
        labelKey: 'system.integrations',
        fallback: 'Connectivity',
        icon: 'cable',
        path: '/system/integrations',
        adminOnly: true,
      },
      {
        // System hosts Settings, Secrets and Capabilities as tabs
        // (`lib/system-page-url.ts`); they are not sidebar entries of their own.
        labelKey: 'system.systemNav',
        fallback: 'Settings',
        icon: 'settings',
        path: SYSTEM_PAGE_PATH,
        adminOnly: true,
      },
      {
        labelKey: 'system.logs',
        fallback: 'Logs',
        icon: 'scroll-text',
        path: '/system/logs',
        adminOnly: true,
      },
      {
        labelKey: 'nav.jobs',
        fallback: 'Jobs',
        icon: 'activity',
        path: '/system/jobs',
        adminOnly: true,
        keywords: ['activity', 'tasks', 'progress', 'adoption'],
      },
      {
        labelKey: 'system.terminal',
        fallback: 'Terminal',
        icon: 'terminal',
        path: '/system/terminal',
        adminOnly: true,
      },
      // "My access" is deliberately NOT listed here: it lives in the sidebar
      // footer's user menu, so it stays out of the "page" search domain too.
    ],
  },
]

/**
 * The manifest the admin UI publishes through `app-source`: every item
 * (the role filter is the aggregator's), the Viewer entry left out because the
 * shell frames Admin and lists the Viewer as an app of its own.
 */
export function buildAdminNavManifest(): AppNavSection[] {
  return NAV_SECTION_SPECS.map((section) => ({
    id: section.key,
    label: section.labelKey === null ? null : { key: section.labelKey, fallback: section.fallback },
    items: section.items
      .filter((item) => item.hiddenWhenEmbedded !== true)
      .map((item) => {
        const requiresCapability = PAGE_REQUIRED_CAPABILITY[item.path]
        return {
          id: item.path,
          label: { key: item.labelKey, fallback: item.fallback },
          icon: item.icon,
          path: item.path,
          ...(item.adminOnly === true ? { adminOnly: true } : {}),
          ...(item.keywords !== undefined ? { keywords: [...item.keywords] } : {}),
          ...(requiresCapability !== undefined ? { requiresCapability } : {}),
        }
      }),
  }))
}
