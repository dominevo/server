/** The chapters of the checklist, in the order a person meets them, and the addresses in each. */
import { humanize } from './model.js'

export interface Area {
  readonly id: string
  readonly name: string
  /** Addresses, the longest that fits wins. */
  readonly paths: readonly string[]
}

export const FRAME_AREA = 'frame'
export const SHARED_AREA = 'shared'
export const WIDGET_AREA = 'widgets'
export const ADDON_FORMS_AREA = 'addon-settings'

export const AREAS: readonly Area[] = [
  {
    id: 'sign-in',
    name: 'Sign-in and first start',
    paths: ['/login', '/change-password', '/approve', '/access-denied', '/*'],
  },
  { id: FRAME_AREA, name: 'The frame: menu, search and navigation', paths: [] },
  { id: 'home', name: 'Home', paths: ['/home'] },
  { id: 'dashboards', name: 'Dashboards', paths: ['/dashboards', '/dashboard'] },
  { id: 'devices', name: 'Devices', paths: ['/devices', '/embed/device'] },
  { id: 'automations', name: 'Automations', paths: ['/automations'] },
  { id: 'history', name: 'History', paths: ['/history'] },
  { id: 'cameras', name: 'Cameras', paths: ['/live', '/embed/player'] },
  { id: 'library', name: 'Library', paths: ['/library'] },
  { id: 'recordings', name: 'Recordings', paths: ['/recordings'] },
  { id: 'detection', name: 'Detection', paths: ['/detection', '/training'] },
  { id: 'integrations', name: 'Integrations', paths: ['/integrations'] },
  { id: 'notifications', name: 'Notifications', paths: ['/notifications'] },
  { id: 'calendars', name: 'Calendars', paths: ['/calendars'] },
  { id: 'nodes', name: 'Nodes', paths: ['/system/nodes'] },
  { id: 'addons', name: 'Addons', paths: ['/system/addons'] },
  { id: 'ai', name: 'AI', paths: ['/system/ai'] },
  { id: 'network', name: 'Network', paths: ['/system/network'] },
  { id: 'access', name: 'Users and access', paths: ['/system/access', '/system/my-access'] },
  { id: 'storage', name: 'Storage and backup', paths: ['/system/storage'] },
  { id: 'settings', name: 'Settings', paths: ['/system/settings'] },
  { id: 'diagnostics', name: 'Diagnostics', paths: ['/system/diagnostics'] },
  { id: 'addon-pages', name: 'Pages of addons: how they open', paths: ['/addon', '/app'] },
  { id: WIDGET_AREA, name: 'Widgets', paths: [] },
  { id: ADDON_FORMS_AREA, name: 'Settings forms the addons bring', paths: [] },
  { id: SHARED_AREA, name: 'Parts used on many pages', paths: [] },
  {
    id: 'workshop',
    name: 'Pages for the people who build it',
    paths: ['/showroom', '/system/design-gallery'],
  },
]

export const OTHER_AREA: Area = { id: 'other', name: 'Found on no page', paths: [] }

/** An addon page is an area of its own: `addon-benchmark`. */
export const addonAreaId = (path: string): string => `addon-${path.replace(/^\/addon\//, '')}`

const fits = (address: string, path: string): boolean =>
  address === path || address.startsWith(`${path}/`)

export function areaOfPath(address: string, areas: readonly Area[] = AREAS): string {
  const [best] = areas
    .flatMap(({ id, paths }) =>
      paths.filter((path) => fits(address, path)).map((path) => ({ id, path })),
    )
    .toSorted((one, other) => other.path.length - one.path.length)
  return best?.id ?? OTHER_AREA.id
}

export const areaName = (area: string): string =>
  [...AREAS, OTHER_AREA].find(({ id }) => id === area)?.name ??
  `Addon page: ${humanize(area.replace(/^addon-/, ''))}`

const ORDER = [...AREAS, OTHER_AREA].map(({ id }) => id)
const rankOf = (area: string): number => {
  const at = ORDER.indexOf(area)
  return at === -1 ? ORDER.length : at
}

/** The areas of these entries, each once, in the order of the checklist; addon pages last. */
export const areasOf = (entries: readonly { readonly area: string }[]): readonly string[] =>
  [...new Set(entries.map(({ area }) => area))].toSorted(
    (one, other) => rankOf(one) - rankOf(other) || (one < other ? -1 : 1),
  )
