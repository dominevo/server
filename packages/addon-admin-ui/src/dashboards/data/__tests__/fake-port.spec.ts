import type { DashboardContent, DashboardDeviceUse } from '@dominevo/types/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { at, HOME, HOME_PAGE, pos, widget } from '../../__fixtures__/documents'
import { createFakePort, type FakeDashboardsPort } from '../fake-port'
import type { Dashboard, DashboardCreateAnswer, DashboardUpdateAnswer } from '../port'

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

describe('createFakePort', () => {
  let alice: FakeDashboardsPort
  let bob: FakeDashboardsPort
  let home: Dashboard

  beforeEach(async () => {
    let clock = 100
    alice = createFakePort({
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

    it('copies without the devices they cannot see', async () => {
      const copy = await bob.duplicate({ id: home.id, title: 'Mine' })
      if (copy.status !== 'saved') throw new Error('the copy was not made')
      expect(copy.dashboard).toMatchObject({ ownerUserId: 'bob', access: 'owner', revision: 1 })
      expect(copy.dashboard.content.title).toBe('Mine')
      const devices = copy.dashboard.content.pages.flatMap((page) =>
        page.sections.flatMap((section) => section.widgets.flatMap((w) => w.devices)),
      )
      expect(devices).toEqual([])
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
