/**
 * The dashboards port of the screenshots: the fake port, holding the demo home. The address says
 * which answer to show: `?dashboards=empty`, `?dashboards=failed`, `?dashboards=not-ready`; and for
 * a save of the editor `conflict`, `refused`, `invalid`, `save-not-ready`, `save-slow` (no answer),
 * `save-away` (the hub is not connected).
 */

import {
  DEMO_ADMIN_HOME,
  DEMO_HOME,
  DEMO_TABLET,
  DEMO_USAGE,
} from '@admin/dashboards/__fixtures__/demo-home'
import { DEMO_ATTENTION } from '@admin/dashboards/__fixtures__/demo-attention'
import { DEMO_SYSTEM } from '@admin/dashboards/__fixtures__/demo-system'
import { DEMO_EXTRAS } from '@admin/dashboards/__fixtures__/demo-extras'
import { DEMO_LARGE } from '@admin/dashboards/__fixtures__/demo-large'
import { completeHome } from '@admin/dashboards/__fixtures__/demo-complete'
import { DEMO_STYLES } from '@admin/dashboards/__fixtures__/demo-styles'
import { DEMO_READINGS } from '@admin/dashboards/__fixtures__/demo-readings'
import { DEMO_ROOMS } from '@admin/dashboards/__fixtures__/demo-rooms'
import { createFakePort } from '@admin/dashboards/data/fake-port'
import type {
  DashboardsPort,
  DashboardUpdate,
  DashboardUpdateAnswer,
} from '@admin/dashboards/data/port'
import { HubNotConnectedError } from '@dominevo/sdk'
import { dashboardEntries } from '../../../../design/catalogue/dashboard-entries'
import { catalogueHome } from '../../../../design/catalogue/dashboard-home'
import catalogue from '../../../../design/catalogue/dashboard-manifest.json'
import { cardDetails } from '../../fixtures/_dashboard-cards'

const CALLER = 'u-admin'
const asked = new URLSearchParams(window.location.search)
const wanted = asked.get('dashboards')
const people = [
  { id: CALLER, admin: wanted === 'admin' || wanted === 'catalogue' },
  { id: 'u-guest', admin: true },
]

const reach = new Map(
  Array.from(
    { length: 300 },
    (_, id) => [id, { level: 'command', camera: true, chart: true }] as const,
  ),
)
const port = createFakePort({
  caller: CALLER,
  people: people.map((person) => (person.admin ? person : { ...person, reach })),
})

/** `extras`: quick chips, backgrounds, second values and the remote style. `large`: every large control and the tiles of one cell. `readings`: the large readings. `rooms`: the rooms. */
const HOMES: ReadonlyMap<string | null, typeof DEMO_HOME> = new Map([
  ['admin', DEMO_ADMIN_HOME],
  ['large', DEMO_LARGE],
  ['styles', DEMO_STYLES],
  ['readings', DEMO_READINGS],
  ['rooms', DEMO_ROOMS],
  ['extras', DEMO_EXTRAS],
  ['attention', DEMO_ATTENTION],
  ['system', DEMO_SYSTEM],
])

/** Every device whose whole card has a sample, or those of `of`. */
const everyWholeCard = (): typeof DEMO_HOME =>
  completeHome(
    cardDetails(asked.get('lang') ?? 'en')
      .map(({ tile }) => tile)
      .filter(({ authority }) => asked.get('of')?.split(',').includes(`${authority}`) ?? true),
    asked.get('sizes') === 'start',
  )

/** Every route loads this file, and the catalogue throws while a widget has no name or sample: built only when asked for. */
function homeToShow(): typeof DEMO_HOME {
  if (wanted === 'catalogue') return catalogueHome(dashboardEntries(catalogue.widgets))
  if (wanted === 'complete') return everyWholeCard()
  return HOMES.get(wanted) ?? DEMO_HOME
}

async function seed(): Promise<void> {
  if (wanted === 'empty') return
  const home = await port.create(homeToShow())
  if (home.status !== 'saved') throw new Error(home.code)
  const guest = port.as('u-guest')
  for (const [content, level] of [
    [DEMO_TABLET, 'edit'],
    [DEMO_USAGE, 'view'],
  ] as const) {
    const made = await guest.create(content)
    if (made.status !== 'saved') throw new Error(made.code)
    await guest.share({ id: made.dashboard.id, userId: CALLER, level })
  }
}
const seeded = seed()

const notReady = (): Error =>
  Object.assign(new Error('no answer'), { data: { i18n: { code: 'system.dashboards-not-ready' } } })
const failure = (): Error => (wanted === 'not-ready' ? notReady() : new Error('no answer'))

async function ready(): Promise<void> {
  if (wanted === 'failed' || wanted === 'not-ready') throw failure()
  await seeded
}

async function save(update: DashboardUpdate): Promise<DashboardUpdateAnswer> {
  switch (wanted) {
    case 'save-slow':
      return new Promise(() => undefined)
    case 'save-away':
      throw new HubNotConnectedError()
    case 'save-not-ready':
      throw notReady()
    case 'invalid':
      return {
        status: 'refused',
        code: 'invalid',
        message: 'the dashboard has more keys than one can hold',
      }
    case 'refused':
      return { status: 'refused', code: 'device-not-visible', deviceIds: [111, 116] }
    case 'conflict': {
      const read = await port.get(update.id)
      if (read.status === 'ok') return { status: 'conflict', current: read.dashboard }
      return read
    }
    default:
      return port.update(update)
  }
}

export const appPort: DashboardsPort = {
  ...port,
  list: async () => {
    await ready()
    return port.list()
  },
  get: async (id) => {
    await ready()
    return port.get(id)
  },
  update: save,
}
