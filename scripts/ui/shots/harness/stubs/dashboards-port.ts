/**
 * The dashboards port of the screenshots: the fake port, holding the demo home. The address says
 * which answer to show: `?dashboards=empty`, `?dashboards=failed`, `?dashboards=not-ready`.
 */
import { DEMO_HOME, DEMO_TABLET, DEMO_USAGE } from '@admin/dashboards/__fixtures__/demo-home'
import { createFakePort } from '@admin/dashboards/data/fake-port'
import type { DashboardsPort } from '@admin/dashboards/data/port'

const CALLER = 'u-admin'
const wanted = new URLSearchParams(window.location.search).get('dashboards')
const people = [
  { id: CALLER, admin: wanted === 'admin' },
  { id: 'u-guest', admin: true },
]

const reach = new Map(
  Array.from(
    { length: 200 },
    (_, id) => [id, { level: 'command', camera: true, chart: true }] as const,
  ),
)
const port = createFakePort({
  caller: CALLER,
  people: people.map((person) => (person.admin ? person : { ...person, reach })),
})

async function seed(): Promise<void> {
  if (wanted === 'empty') return
  const home = await port.create(DEMO_HOME)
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

function failure(): Error {
  const error = new Error('no answer')
  return wanted === 'not-ready'
    ? Object.assign(error, { data: { i18n: { code: 'system.dashboards-not-ready' } } })
    : error
}

async function ready(): Promise<void> {
  if (wanted === 'failed' || wanted === 'not-ready') throw failure()
  await seeded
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
}
