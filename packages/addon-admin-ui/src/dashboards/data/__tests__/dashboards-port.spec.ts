/** What every port answers: the fake one, and the hub's over a socket. */
import type { System } from '@dominevo/sdk'
import {
  DASHBOARDS_PER_OWNER,
  type DashboardContent,
  type DashboardDeviceUse,
} from '@dominevo/types/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { at, HOME, HOME_PAGE, LAMP, OVEN, pos, widget } from '../../__fixtures__/documents'
import { createFakePort, type FakeDashboardsPort } from '../fake-port'
import { createHubPort } from '../hub-port'
import { sendNow } from '../../admin/send-now'
import type { Dashboard, DashboardCreateAnswer, DashboardUpdateAnswer } from '../port'
import { DashboardsHub } from './dashboards-hub'

function savedOf(answer: DashboardCreateAnswer): Dashboard {
  if (answer.status !== 'saved') throw new Error(`refused: ${answer.code}`)
  return answer.dashboard
}

const all = (level: DashboardDeviceUse['level']): DashboardDeviceUse => ({
  level,
  camera: true,
  chart: true,
})
const see = (level: DashboardDeviceUse['level']): DashboardDeviceUse => ({
  level,
  camera: false,
  chart: false,
})

/** The kitchen camera widget turned into another widget on `devices`. */
const withCameraAs = (widgetId: string, ...devices: number[]): DashboardContent => ({
  ...HOME,
  pages: [
    {
      ...HOME_PAGE,
      sections: HOME_PAGE.sections.map((section) => ({
        ...section,
        widgets: section.widgets.map((w) =>
          w.id === 'camkitch' ? widget('camkitch', widgetId, devices) : w,
        ),
      })),
    },
  ],
})

type Through = (fake: FakeDashboardsPort) => Promise<FakeDashboardsPort>

/** What a spec opened, closed after it. */
let opened: readonly (() => void | Promise<void>)[] = []

const throughHub: Through = async (fake) => {
  const hub = await DashboardsHub.start(fake)
  const as = (userId: string): FakeDashboardsPort => {
    let system: System | null = null
    const client = (): System['trpcClient'] => {
      if (system === null) {
        system = hub.open(userId)
        opened = [() => system?.close(), ...opened]
      }
      return system.trpcClient
    }
    return { ...createHubPort(client, sendNow), as }
  }
  opened = [...opened, () => hub.goAway()]
  return as('alice')
}

const PORTS: readonly (readonly [string, Through])[] = [
  ['the fake port', async (fake) => fake],
  ['the port of the hub', throughHub],
]

// The socket of Node refuses the events of the test page.
beforeEach(() => vi.stubGlobal('WebSocket', WebSocket))
afterEach(async () => {
  for (const close of opened) await close()
  opened = []
  vi.unstubAllGlobals()
})

describe.each(PORTS)('%s', (_name, through) => {
  let alice: FakeDashboardsPort
  let bob: FakeDashboardsPort
  let home: Dashboard

  beforeEach(async () => {
    let clock = 100
    const fake = createFakePort({
      caller: 'alice',
      now: () => (clock += 1),
      people: [
        {
          id: 'alice',
          reach: new Map([1, 2, 3, 4].map((device) => [device, all('command')])),
        },
        {
          id: 'bob',
          reach: new Map([
            [4, see('view')],
            [5, see('command')],
          ]),
        },
        { id: 'root', admin: true },
      ],
    })
    alice = await through(fake)
    bob = alice.as('bob')
    home = savedOf(await alice.create(HOME))
  })

  const update = (
    port: FakeDashboardsPort,
    content: DashboardContent,
    baseRevision = home.revision,
  ): Promise<DashboardUpdateAnswer> => port.update({ id: home.id, baseRevision, content })

  it('creates at revision 1, owned by the caller, and lists its pages', async () => {
    expect(home).toMatchObject({
      ownerUserId: 'alice',
      access: 'owner',
      revision: 1,
      updatedBy: 'alice',
      content: HOME,
    })
    expect(await alice.list()).toEqual([
      {
        id: home.id,
        title: 'Our home',
        ownerUserId: 'alice',
        access: 'owner',
        revision: 1,
        updatedAt: home.updatedAt,
        pages: [{ id: 'pagehome', title: 'Home' }],
      },
    ])
  })

  it('lists by title', async () => {
    await alice.create({ ...HOME, title: 'Attic' })
    expect((await alice.list()).map(({ title }) => title)).toEqual(['Attic', 'Our home'])
  })

  it('a save raises the revision; one from an older revision writes nothing and answers the current', async () => {
    const first = await update(alice, { ...HOME, title: 'First' })
    expect(first).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
    const second = await update(alice, { ...HOME, title: 'Second' })
    expect(second).toMatchObject({
      status: 'conflict',
      current: { revision: 2, content: { title: 'First' } },
    })
    const read = await alice.get(home.id)
    expect(read).toMatchObject({ status: 'ok', dashboard: { content: { title: 'First' } } })
    expect(await update(alice, { ...HOME, title: 'Second' }, 2)).toMatchObject({
      status: 'saved',
      dashboard: { revision: 3 },
    })
  })

  it('a dashboard the caller may not open is not found, in every method', async () => {
    const missing = { status: 'not-found' }
    expect(await bob.list()).toEqual([])
    expect(await bob.get(home.id)).toEqual(missing)
    expect(await update(bob, HOME)).toEqual(missing)
    expect(await bob.duplicate({ id: home.id, title: 'Mine' })).toEqual(missing)
    expect(await bob.delete(home.id)).toEqual(missing)
  })

  it('a viewer opens it and may neither save nor delete; an admin is an owner', async () => {
    await alice.share({ id: home.id, userId: 'bob', level: 'view' })
    const refused = { status: 'refused', code: 'not-allowed' }
    expect(await bob.get(home.id)).toMatchObject({ status: 'ok', dashboard: { access: 'view' } })
    expect(await update(bob, HOME)).toEqual(refused)
    expect(await bob.delete(home.id)).toEqual(refused)
    expect(await alice.as('root').get(home.id)).toMatchObject({ dashboard: { access: 'owner' } })
  })

  const invalid = {
    status: 'refused',
    code: 'invalid',
    message: 'a dashboard needs at least one page',
  }

  it('answers an invalid document with its message, and creates none', async () => {
    expect(await update(alice, { ...HOME, pages: [] })).toEqual(invalid)
    expect(await alice.create({ ...HOME, pages: [] })).toEqual(invalid)
    expect(await alice.list()).toHaveLength(1)
  })

  it('answers a copy with an invalid title, and makes none', async () => {
    expect(await alice.duplicate({ id: home.id, title: 'x'.repeat(121) })).toEqual({
      status: 'refused',
      code: 'invalid',
      message: 'the dashboard has a title over 120 characters',
    })
    expect(await alice.list()).toHaveLength(1)
    expect(await bob.duplicate({ id: home.id, title: 'x'.repeat(121) })).toEqual({
      status: 'not-found',
    })
  })

  it('refuses one dashboard more than a person may own, made or copied, and keeps the others', async () => {
    for (let made = 1; made < DASHBOARDS_PER_OWNER; made += 1) savedOf(await alice.create(HOME))
    const tooMany = {
      status: 'refused',
      code: 'invalid',
      message: 'one person can own 50 dashboards; delete one first',
    }
    // The limit is said after a broken document and before the devices.
    expect(await alice.create({ ...HOME, pages: [] })).toEqual(invalid)
    expect(await alice.create(withCameraAs('camera', 9))).toEqual(tooMany)
    expect(await alice.duplicate({ id: home.id, title: 'x'.repeat(121) })).toMatchObject({
      message: 'the dashboard has a title over 120 characters',
    })
    expect(await alice.duplicate({ id: home.id, title: 'One more' })).toEqual(tooMany)
    expect(await alice.list()).toHaveLength(DASHBOARDS_PER_OWNER)

    // The limit is of each person, and an owner who deletes one can make another.
    expect(await alice.as('root').create(HOME)).toMatchObject({ status: 'saved' })
    await alice.delete(home.id)
    expect(await alice.create(HOME)).toMatchObject({ status: 'saved' })
  })

  it('shares no object with its callers, in or out, and keeps unknown keys', async () => {
    const filter = { rooms: ['Kitchen'] }
    const later = { ...HOME, theme: { accent: 'warm' } }
    const nested = (): DashboardContent => {
      const sections = HOME_PAGE.sections.map((section) => ({
        ...section,
        widgets: section.widgets.map((w) => ({ ...w, config: { filter } })),
      }))
      return { ...later, pages: [{ ...HOME_PAGE, sections }] }
    }
    const expected = structuredClone(nested())
    const made = savedOf(await alice.create(nested()))
    const saved = await update(alice, nested())
    filter.rooms.push('Hall')
    const reread = async (id: string): Promise<DashboardContent> => {
      const read = await alice.get(id)
      if (read.status !== 'ok') throw new Error(read.status)
      return read.dashboard.content
    }
    expect(await reread(made.id)).toEqual(expected)
    expect(await reread(home.id)).toEqual(expected)

    if (saved.status !== 'saved') throw new Error(saved.status)
    for (const content of [made.content, saved.dashboard.content, await reread(home.id)]) {
      content.pages.splice(0)
    }
    expect(await reread(made.id)).toEqual(expected)
    expect(await reread(home.id)).toEqual(expected)
  })

  it('answers a grant as a new object every time', async () => {
    const given = await alice.share({ id: home.id, userId: 'bob', level: 'view' })
    const [first] = await alice.listGrants(home.id)
    const [second] = await alice.listGrants(home.id)
    expect(first).toEqual(given)
    expect(first).not.toBe(given)
    expect(second).not.toBe(first)
  })

  it('checks in order: found, allowed, revision, document, devices', async () => {
    const broken = { ...withCameraAs('device-tile', 6), title: 'x'.repeat(121) }
    expect(await update(bob, broken, 0)).toEqual({ status: 'not-found' })
    await alice.share({ id: home.id, userId: 'bob', level: 'view' })
    expect(await update(bob, broken, 0)).toEqual({ status: 'refused', code: 'not-allowed' })
    await alice.share({ id: home.id, userId: 'bob', level: 'edit' })
    expect(await update(bob, broken, 0)).toMatchObject({ status: 'conflict' })
    expect(await update(bob, broken)).toMatchObject({ code: 'invalid' })
    expect(await bob.create(broken)).toMatchObject({ code: 'invalid' })
    expect(await update(bob, withCameraAs('device-tile', 6))).toMatchObject({
      code: 'device-not-visible',
    })
  })

  it('checks every device of a new document', async () => {
    expect(await bob.create(HOME)).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [1, 2, 3],
    })
  })

  it('takes a new or changed automatic widget from an admin only, and leaves one as it is alone', async () => {
    const withList = (kind: string, title = ''): DashboardContent => ({
      title: 'Lists',
      pages: [
        {
          ...HOME_PAGE,
          sections: [
            {
              id: 'kitchen1',
              title,
              widgets: [
                widget('autolist', 'auto-list', [], {
                  rule: { kind, test: 'active' },
                  sort: 'room',
                  limit: 10,
                  empty: 'say',
                }),
              ],
            },
          ],
          layouts: {
            phone: { sections: [pos('kitchen1', 0, 0, 4, at('autolist', 0, 0, 4, 2))] },
          },
        },
      ],
    })
    const refused = { status: 'refused', code: 'admin-only', widgetIds: ['autolist'] }
    expect(await bob.create(withList('light'))).toEqual(refused)
    const root = alice.as('root')
    const made = savedOf(await root.create(withList('light')))
    await root.share({ id: made.id, userId: 'bob', level: 'edit' })
    const save = (content: DashboardContent, baseRevision: number) =>
      bob.update({ id: made.id, baseRevision, content })
    expect(await save(withList('switch'), 1)).toEqual(refused)
    expect(await save(withList('light', 'Kitchen'), 1)).toMatchObject({ status: 'saved' })
  })

  it('an owner needs only to see a device to place any widget on it', async () => {
    const onlySeen = (widgetId: string): DashboardContent => {
      const sections = [{ id: 'kitchen1', title: '', widgets: [widget('tileoven', widgetId, [4])] }]
      const layouts = {
        phone: { sections: [pos('kitchen1', 0, 0, 4, at('tileoven', 0, 0, 2, 1))] },
      }
      return { ...HOME, pages: [{ ...HOME_PAGE, sections, layouts }] }
    }
    const own = savedOf(await bob.create(onlySeen('sensor-chart')))
    const content = onlySeen('device-tile')
    expect(await bob.update({ id: own.id, baseRevision: 1, content })).toMatchObject({
      status: 'saved',
    })
    expect(await update(alice, withCameraAs('camera', 9))).toMatchObject({
      code: 'device-not-visible',
      deviceIds: [9],
    })
  })

  it('an owner keeps a device already there that they no longer see, and opens it no further', async () => {
    const reach = new Map([1, 2, 3].map((device) => [device, all('command')]))
    const fake = createFakePort({ caller: 'alice', people: [{ id: 'alice', reach }] })
    const hub = await through(fake)
    const own = savedOf(await hub.create(HOME))
    reach.delete(2)
    const save = (content: DashboardContent, baseRevision: number) =>
      hub.update({ id: own.id, baseRevision, content })
    expect(await save({ ...HOME, title: 'Renamed' }, 1)).toMatchObject({ status: 'saved' })
    expect(await save(withCameraAs('device-tile', 2), 2)).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [2],
    })
  })

  describe('an editor', () => {
    beforeEach(() => alice.share({ id: home.id, userId: 'bob', level: 'edit' }))
    const refused = (code: string, deviceIds: number[]) => ({ status: 'refused', code, deviceIds })

    it('keeps devices already there that they cannot see', async () => {
      expect(await update(bob, { ...HOME, title: 'Renamed' })).toMatchObject({
        status: 'saved',
        dashboard: { access: 'edit', updatedBy: 'bob' },
      })
    })

    it('cannot turn a camera into something that operates its device', async () => {
      expect(await update(bob, withCameraAs('device-tile', 2))).toEqual(
        refused('device-not-visible', [2]),
      )
      expect(await update(bob, withCameraAs('sensor-chart', 2))).toEqual(
        refused('device-not-visible', [2]),
      )
    })

    it('adds only what they reach on their own, with that very right', async () => {
      expect(await update(bob, withCameraAs('device-tile', 6))).toEqual(
        refused('device-not-visible', [6]),
      )
      expect(await update(bob, withCameraAs('device-tile', 4))).toEqual(
        refused('device-not-allowed', [4]),
      )
      expect(await update(bob, withCameraAs('camera', 5))).toEqual(
        refused('device-not-allowed', [5]),
      )
      expect(await update(bob, withCameraAs('sensor-chart', 5))).toEqual(
        refused('device-not-allowed', [5]),
      )
      expect(await update(bob, withCameraAs('device-tile', 5))).toMatchObject({ status: 'saved' })
    })

    it('is told first, and only, of the devices they cannot see', async () => {
      expect(await update(bob, withCameraAs('sensor-chart', 4, 6))).toEqual(
        refused('device-not-visible', [6]),
      )
    })

    it('copies without the devices they cannot see', async () => {
      const copy = await bob.duplicate({ id: home.id, title: 'Mine' })
      if (copy.status !== 'saved') throw new Error('the copy was not made')
      expect(copy.dashboard).toMatchObject({ ownerUserId: 'bob', access: 'owner', revision: 1 })
      expect(copy.dashboard.content.title).toBe('Mine')
    })

    it('copies without the widgets that lose every device, wherever they are placed', async () => {
      const chart = (...devices: number[]) => widget('chartall', 'sensor-chart', devices)
      const scene = widget('scenebye', 'scene-button', [])
      const placed = [
        pos('kitchen1', 0, 0, 4, at('tileoven', 0, 0, 2, 1), at('chartall', 0, 1, 4, 2)),
        pos('hallway1', 0, 3, 4, at('tilelamp', 0, 0, 2, 1), at('scenebye', 2, 0, 2, 1)),
      ]
      const left = [
        pos('kitchen1', 0, 0, 4, at('chartall', 0, 1, 4, 2)),
        pos('hallway1', 0, 3, 4, at('scenebye', 2, 0, 2, 1)),
      ]
      const page = {
        ...HOME_PAGE,
        sections: [
          { id: 'kitchen1', title: 'Kitchen', widgets: [OVEN, chart(3, 4)] },
          { id: 'hallway1', title: 'Hall', widgets: [LAMP, scene] },
        ],
        layouts: {
          phone: { sections: placed },
          desktop: { sections: placed },
          wide: { sections: placed },
        },
      }
      expect(await update(alice, { ...HOME, pages: [page] })).toMatchObject({ status: 'saved' })

      const copy = await bob.duplicate({ id: home.id, title: 'Mine' })
      if (copy.status !== 'saved') throw new Error('the copy was not made')
      expect(copy.dashboard.content.pages).toEqual([
        {
          ...page,
          sections: [
            { id: 'kitchen1', title: 'Kitchen', widgets: [chart(4)] },
            { id: 'hallway1', title: 'Hall', widgets: [scene] },
          ],
          layouts: {
            phone: { sections: left },
            desktop: { sections: left },
            wide: { sections: left },
          },
        },
      ])
      expect(await alice.get(home.id)).toMatchObject({ dashboard: { content: { pages: [page] } } })
    })
  })

  it('sharing twice replaces the level; unsharing closes it; deleting drops the grants', async () => {
    await alice.share({ id: home.id, userId: 'bob', level: 'view' })
    await alice.share({ id: home.id, userId: 'bob', level: 'edit' })
    expect(await alice.listGrants(home.id)).toMatchObject([
      { userId: 'bob', level: 'edit', grantedBy: 'alice' },
    ])
    await expect(bob.listGrants(home.id)).rejects.toThrow('owner')
    expect(await alice.unshare({ id: home.id, userId: 'bob' })).toEqual({ removed: true })
    expect(await alice.unshare({ id: home.id, userId: 'bob' })).toEqual({ removed: false })
    expect(await bob.get(home.id)).toEqual({ status: 'not-found' })
    expect(await alice.delete(home.id)).toEqual({ status: 'deleted' })
    expect(await alice.get(home.id)).toEqual({ status: 'not-found' })
    await expect(alice.listGrants(home.id)).rejects.toThrow('no dashboard')
  })
})
