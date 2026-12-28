/**
 * The `dashboards` provider against the real records engine (planning#765).
 */
import { DashboardIdSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { dashboardRecordKinds } from '../record-kinds.js'
import {
  ALICE,
  BOB,
  camera,
  CAROL,
  chart,
  doc,
  make,
  type Rights,
  ROOT,
  tile,
  world,
} from './support.js'

const LOCK = 7
const LAMP = 8

/** Alice owns a dashboard with a camera widget on the lock; Bob may edit it and only watches it. */
async function lockThroughCamera() {
  const w = await world({
    rights: {
      alice: { sees: [LOCK, LAMP], command: [LOCK, LAMP], watch: [LOCK] },
      bob: { sees: [LOCK], watch: [LOCK] },
    },
  })
  const id = await make(w, ALICE, doc('Door', [camera('widget01', LOCK)]))
  await w.share(id, 'bob', 'edit')
  return { w, id }
}

describe('dashboards: who opens what', () => {
  it('list and get name the access of the caller; a stranger finds nothing', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'view')

    const accessFor = async (caller: typeof ALICE) =>
      (await w.service.list({ caller })).map((row) => [row.id, row.access])
    expect(await accessFor(ALICE)).toEqual([[id, 'owner']])
    expect(await accessFor(BOB)).toEqual([[id, 'view']])
    expect(await accessFor(ROOT)).toEqual([[id, 'owner']])
    expect(await accessFor(CAROL)).toEqual([])

    expect(await w.service.get({ caller: BOB, id })).toMatchObject({
      status: 'ok',
      dashboard: { access: 'view', ownerUserId: 'alice', revision: 1, updatedBy: 'alice' },
    })
    expect(await w.service.get({ caller: CAROL, id })).toEqual({ status: 'not-found' })
    expect(await w.service.get({ caller: ROOT, id: 'nosuchid1' })).toEqual({ status: 'not-found' })
  })

  it('a summary carries the pages and no widget', async () => {
    const w = await world()
    await make(w, ALICE, doc('Mine', []))
    const [row] = await w.service.list({ caller: ALICE })
    expect(row).toMatchObject({ title: 'Mine', pages: [{ id: 'page0001', title: 'Home' }] })
    expect(row).not.toHaveProperty('content')
  })

  it('a stranger may not update, duplicate or delete, and learns nothing', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    const nothing = { status: 'not-found' }
    expect(
      await w.service.update({ caller: CAROL, id, baseRevision: 9, content: 'broken' }),
    ).toEqual(nothing)
    expect(await w.service.duplicate({ caller: CAROL, id, title: 'x' })).toEqual(nothing)
    expect(await w.service.delete({ caller: CAROL, id })).toEqual(nothing)
    expect((await w.service.get({ caller: ALICE, id })).status).toBe('ok')
  })

  it('an editor may not delete', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'edit')
    expect(await w.service.delete({ caller: BOB, id })).toEqual({
      status: 'refused',
      code: 'not-allowed',
    })
    expect((await w.service.get({ caller: ALICE, id })).status).toBe('ok')
  })
})

describe('dashboards: a save', () => {
  it('makes a legal id, keeps unknown keys and raises the revision', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP] } } })
    const content = doc('Mine', [tile('widget01', LAMP)])
    const id = await make(w, ALICE, content)
    expect(DashboardIdSchema.safeParse(id).success).toBe(true)
    const saved = await w.service.update({ caller: ALICE, id, baseRevision: 1, content })
    expect(saved).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
    const read = await w.restart().get({ caller: ALICE, id })
    expect(read).toMatchObject({ status: 'ok', dashboard: { content } })
    expect(JSON.stringify(read)).toContain('futureKey')
    expect(w.changed.mock.calls.map(([{ id: of, revision }]) => [of, revision])).toEqual([
      [id, 1],
      [id, 2],
    ])
  })

  it('keeps the style of a widget through a save, also one it does not know', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP], command: [LAMP] } } })
    const styled = (title: string) =>
      doc(title, [
        { ...tile('widget01', LAMP), look: { style: 'control' } },
        { ...tile('widget02', LAMP), look: { style: 'hologram' } },
      ])
    const id = await make(w, ALICE, styled('Mine'))
    const first = await w.service.get({ caller: ALICE, id })
    if (first.status !== 'ok') throw new Error(first.status)
    const renamed = { ...first.dashboard.content, title: 'Ours' }
    await w.service.update({ caller: ALICE, id, baseRevision: 1, content: renamed })

    const read = await w.restart().get({ caller: ALICE, id })
    if (read.status !== 'ok') throw new Error(read.status)
    const [section] = read.dashboard.content.pages.flatMap((page) => page.sections)
    expect(read.dashboard.content.title).toBe('Ours')
    expect(section?.widgets.map(({ look }) => look)).toEqual([
      { style: 'control' },
      { style: 'hologram' },
    ])
  })

  it('answers an invalid document with a message, in create and in update', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    const broken = { ...doc('Mine', []), pages: [] }
    const invalid = {
      status: 'refused',
      code: 'invalid',
      message: 'a dashboard needs at least one page',
    }
    expect(await w.service.create({ caller: ALICE, content: broken })).toEqual(invalid)
    expect(await w.service.create({ caller: ALICE, content: undefined })).toMatchObject({
      code: 'invalid',
    })
    expect(await w.service.update({ caller: ALICE, id, baseRevision: 1, content: broken })).toEqual(
      invalid,
    )
  })

  it('checks in order: not-allowed, conflict, invalid, devices', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'view')
    const update = (caller: typeof ALICE, baseRevision: number, content: unknown) =>
      w.service.update({ caller, id, baseRevision, content })

    expect(await update(BOB, 9, 'broken')).toEqual({ status: 'refused', code: 'not-allowed' })
    expect(await update(ALICE, 9, 'broken')).toMatchObject({
      status: 'conflict',
      current: { id, revision: 1, access: 'owner' },
    })
    expect(await update(ALICE, 1, 'broken')).toMatchObject({ code: 'invalid' })
    expect(await update(ALICE, 1, doc('Mine', [tile('widget01', 99)]))).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [99],
    })
    expect(await w.service.get({ caller: ALICE, id })).toMatchObject({ dashboard: { revision: 1 } })
  })

  it('two saves from one revision: the second is a conflict and writes nothing', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    const [first, second] = await Promise.all(
      ['One', 'Two'].map((title) =>
        w.service.update({ caller: ALICE, id, baseRevision: 1, content: doc(title, []) }),
      ),
    )
    expect(first).toMatchObject({ status: 'saved' })
    expect(second).toMatchObject({ status: 'conflict', current: { content: { title: 'One' } } })
  })

  it('an account that is gone or disabled makes no dashboard', async () => {
    const w = await world({ gone: ['alice'] })
    expect(await w.service.create({ caller: ALICE, content: doc('Mine', []) })).toEqual({
      status: 'refused',
      code: 'not-allowed',
    })
  })
})

describe('dashboards: the devices of a save', () => {
  it('create checks every device', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP] } } })
    expect(
      await w.service.create({
        caller: ALICE,
        content: doc('Mine', [tile('widget01', LAMP, 98), camera('widget02', 99)]),
      }),
    ).toEqual({ status: 'refused', code: 'device-not-visible', deviceIds: [98, 99] })
  })

  it('a device that is only looked at is checked too, for the owner and for an editor', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP] }, bob: { sees: [LAMP] } } })
    const later = (id: string, device: number) => ({
      id,
      widgetId: 'widget-of-a-later-hub',
      devices: [device],
    })
    const id = await make(w, ALICE, doc('Mine', [later('widget01', LAMP)]))
    await w.share(id, 'bob', 'edit')
    for (const caller of [ALICE, BOB]) {
      expect(
        await w.service.update({
          caller,
          id,
          baseRevision: 1,
          content: doc('Mine', [later('widget01', LAMP), later('widget02', LOCK)]),
        }),
      ).toEqual({ status: 'refused', code: 'device-not-visible', deviceIds: [LOCK] })
    }
  })

  it('the owner needs only to see a device, whatever the widget opens', async () => {
    const w = await world({ rights: { alice: { sees: [LOCK] } } })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LOCK)]))
    expect(
      await w.service.update({
        caller: ALICE,
        id,
        baseRevision: 1,
        content: doc('Mine', [
          tile('widget01', LOCK),
          camera('widget02', LOCK),
          chart('widget03', LOCK),
        ]),
      }),
    ).toMatchObject({ status: 'saved' })
  })

  it('an editor may not turn a camera widget into a tile that commands the device', async () => {
    const { w, id } = await lockThroughCamera()
    expect(
      await w.service.update({
        caller: BOB,
        id,
        baseRevision: 1,
        content: doc('Door', [tile('widget01', LOCK)]),
      }),
    ).toEqual({ status: 'refused', code: 'device-not-allowed', deviceIds: [LOCK] })
  })

  it('an editor may not add a camera or a chart on a device already there without that right', async () => {
    const w = await world({
      rights: { alice: { sees: [LAMP] }, bob: { sees: [LAMP], command: [LAMP] } },
    })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LAMP)]))
    await w.share(id, 'bob', 'edit')
    for (const added of [camera('widget02', LAMP), chart('widget02', LAMP)]) {
      expect(
        await w.service.update({
          caller: BOB,
          id,
          baseRevision: 1,
          content: doc('Mine', [tile('widget01', LAMP), added]),
        }),
      ).toEqual({ status: 'refused', code: 'device-not-allowed', deviceIds: [LAMP] })
    }
  })

  it('an editor keeps a device they cannot see, but adds none', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP, LOCK] } } })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LAMP)]))
    await w.share(id, 'bob', 'edit')
    const save = (baseRevision: number, ...widgets: Parameters<typeof doc>[1]) =>
      w.service.update({ caller: BOB, id, baseRevision, content: doc('Renamed', widgets) })
    expect(await save(1, tile('widget01', LAMP))).toMatchObject({
      status: 'saved',
      dashboard: { access: 'edit', updatedBy: 'bob', ownerUserId: 'alice' },
    })
    expect(await save(2, tile('widget01', LAMP, LOCK))).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [LOCK],
    })
  })

  it('names the devices the editor cannot see first, and only those (12g)', async () => {
    const w = await world({
      rights: { alice: { sees: [LAMP, LOCK] }, bob: { sees: [LAMP] } },
    })
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'edit')
    const save = (...widgets: Parameters<typeof doc>[1]) =>
      w.service.update({ caller: BOB, id, baseRevision: 1, content: doc('Mine', widgets) })
    expect(await save(tile('widget01', LAMP), tile('widget02', LOCK))).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [LOCK],
    })
    expect(await save(tile('widget01', LAMP))).toEqual({
      status: 'refused',
      code: 'device-not-allowed',
      deviceIds: [LAMP],
    })
  })

  it.each([
    ['the owner', ALICE],
    ['an editor', BOB],
  ])('a placed device %s no longer sees may stay as it is, never open further (12h)', async (_who, caller) => {
    const lost: Record<string, Rights> = { alice: { sees: [LAMP] }, bob: {} }
    const w = await world({ rights: lost })
    const id = await make(w, ALICE, doc('Mine', [camera('widget01', LAMP)]))
    await w.share(id, 'bob', 'edit')
    lost['alice'] = {}
    const save = (baseRevision: number, ...widgets: Parameters<typeof doc>[1]) =>
      w.service.update({ caller, id, baseRevision, content: doc('Renamed', widgets) })
    expect(await save(1, camera('widget01', LAMP))).toMatchObject({ status: 'saved' })
    expect(await save(2, camera('widget01', LAMP), tile('widget02', LAMP))).toEqual({
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: [LAMP],
    })
  })

  it('a caller who is not an administrator is never judged as one, whatever their row says', async () => {
    const w = await world()
    const narrowed = { userId: 'root', isAdmin: false }
    expect(
      await w.service.create({ caller: narrowed, content: doc('Mine', [tile('widget01', LAMP)]) }),
    ).toMatchObject({ code: 'device-not-visible' })
  })

  it('saves nothing with a device while the hub cannot say who reaches it', async () => {
    const w = await world({ reachOf: () => null })
    await expect(
      w.service.create({ caller: ROOT, content: doc('Mine', [tile('widget01', LAMP)]) }),
    ).rejects.toThrow('Device access cannot be checked yet')
    expect(await w.service.list({ caller: ROOT })).toEqual([])
  })
})

describe('dashboards: duplicate and delete', () => {
  it('the copy belongs to the caller and drops the devices they cannot see', async () => {
    const w = await world({
      rights: { alice: { sees: [LAMP, LOCK] }, bob: { sees: [LAMP] } },
    })
    const id = await make(
      w,
      ALICE,
      doc('Mine', [tile('widget01', LAMP, LOCK), tile('widget02', LOCK), tile('widget03')]),
    )
    await w.share(id, 'bob', 'view')
    const copy = await w.service.duplicate({ caller: BOB, id, title: 'Copy' })
    if (copy.status !== 'saved') throw new Error('not saved')
    expect(copy.dashboard).toMatchObject({ ownerUserId: 'bob', access: 'owner', revision: 1 })
    expect(copy.dashboard.id).not.toBe(id)
    expect(copy.dashboard.content.title).toBe('Copy')
    expect(copy.dashboard.content.pages[0]?.sections[0]?.widgets.map((x) => x.devices)).toEqual([
      [LAMP],
      [],
    ])
    const { phone, desktop } = copy.dashboard.content.pages[0]?.layouts ?? {}
    for (const layout of [phone, desktop]) {
      expect(layout?.sections[0]?.widgets.map((x) => x.id)).toEqual(['widget01', 'widget03'])
    }
    expect(await w.sharing.grantsFor('dashboard', copy.dashboard.id)).toEqual([])
  })

  it('a bad title is answered, after "may not open it", and copies nothing (12i)', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    const title = 'x'.repeat(121)
    expect(await w.service.duplicate({ caller: CAROL, id, title })).toEqual({ status: 'not-found' })
    expect(await w.service.duplicate({ caller: ALICE, id, title })).toEqual({
      status: 'refused',
      code: 'invalid',
      message: expect.stringContaining('title'),
    })
    expect(await w.service.list({ caller: ALICE })).toHaveLength(1)
  })

  it('deleting drops the grants', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'view')
    expect(await w.service.delete({ caller: ALICE, id })).toEqual({ status: 'deleted' })
    expect(await w.sharing.grantsFor('dashboard', id)).toEqual([])
    expect(w.service.index.accessOf('bob', id)).toBeNull()
  })

  it('a deleted user takes their dashboards and those grants; the count is readable before', async () => {
    const w = await world()
    const shared = await make(w, ALICE, doc('Shared', []))
    await make(w, ALICE, doc('Private', []))
    const bobs = await make(w, BOB, doc('Bob', []))
    await w.share(shared, 'bob', 'edit')
    expect(await w.service.countForUser({ userId: 'alice' })).toEqual({ total: 2, shared: 1 })
    expect(await w.service.wipeUser('alice')).toBe(2)
    expect(await w.sharing.grantsOfKind('dashboard')).toEqual([])
    expect((await w.service.list({ caller: ROOT })).map((row) => row.id)).toEqual([bobs])
  })

  it('the boot sweep takes what a half-failed delete left, and nothing else', async () => {
    const w = await world()
    const kept = await make(w, ALICE, doc('Kept', []))
    await w.share(kept, 'bob', 'view')
    const dead = await make(w, CAROL, doc('Dead', []))
    await w.share(dead, 'bob', 'view')
    const lost = await make(w, ALICE, doc('Lost', []))
    await w.share(lost, 'bob', 'view')
    await w.records.kind(dashboardRecordKinds.dashboards).delete(lost)
    expect(await w.service.sweepOrphans(async () => new Set(['alice', 'bob']))).toEqual({
      dashboards: 1,
      grants: 1,
    })
    expect((await w.sharing.grantsOfKind('dashboard')).map((g) => g.resource.id)).toEqual([kept])
  })
})

describe('dashboards: the index', () => {
  it('answers no until it is loaded', async () => {
    const w = await world({ rights: { alice: { sees: [LOCK] } } })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LOCK)]))
    const restarted = w.restart()
    expect(restarted.index.accessOf('alice', id)).toBeNull()
    expect(restarted.index.offersOf('alice', LOCK)).toEqual([])
    await restarted.load()
    expect(restarted.index.offersOf('alice', LOCK)).toEqual([
      {
        dashboardId: id,
        ownerUserId: 'alice',
        access: 'owner',
        use: { level: 'command', camera: false, chart: false },
      },
    ])
  })

  it('follows every write of a dashboard and of its grants', async () => {
    const { w, id } = await lockThroughCamera()
    const offered = () => w.service.index.offersOf('bob', LOCK).map((o) => [o.access, o.use])
    expect(offered()).toEqual([['edit', { level: 'view', camera: true, chart: false }]])
    await w.share(id, 'bob', 'view')
    expect(offered()).toEqual([['view', { level: 'view', camera: true, chart: false }]])
    await w.service.update({
      caller: ALICE,
      id,
      baseRevision: 1,
      content: doc('Door', [tile('widget01', LOCK)]),
    })
    expect(offered()).toEqual([['view', { level: 'command', camera: false, chart: false }]])
    await w.service.grantWrite(id, () =>
      w.sharing.revoke(ALICE, { resource: { kind: 'dashboard', id }, userId: 'bob' }),
    )
    expect(offered()).toEqual([])
    expect(w.service.index.offersOf('carol', LOCK)).toEqual([])
  })

  it('a dashboard that cannot be read again leaves the index', async () => {
    let broken = false
    const w = await world({
      rights: { alice: { sees: [LOCK] } },
      shares: (real) => ({
        grantsFor: (kind, id) =>
          broken ? Promise.reject(new Error('store down')) : real.grantsFor(kind, id),
        grantOf: (resource, userId) => real.grantOf(resource, userId),
        grantsOfKind: (kind) => real.grantsOfKind(kind),
        wipeResource: (resource) => real.wipeResource(resource),
      }),
    })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LOCK)]))
    await w.share(id, 'bob', 'view')
    expect(w.service.index.offersOf('bob', LOCK)).toHaveLength(1)
    broken = true
    await w.service.grantWrite(id, () =>
      w.sharing.revoke(ALICE, { resource: { kind: 'dashboard', id }, userId: 'bob' }),
    )
    expect(w.service.index.offersOf('bob', LOCK)).toEqual([])
  })
})
