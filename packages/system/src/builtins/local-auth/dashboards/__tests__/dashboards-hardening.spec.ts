/** What the security review of the dashboards asked for (planning#765), one describe for each point. */
import { DASHBOARDS_PER_OWNER, readErrorI18n } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_RECENT_EVENTS } from '../../../../kernel/moleculer/event-bus-core.js'
import { isDashboardEventFor, noteDashboardEvent } from '../dashboard-event-audience.js'
import { dashboardRecordKinds } from '../record-kinds.js'
import { ALICE, BOB, CAROL, doc, make, ROOT, tile, type World, world } from './support.js'

const LAMP = 7
const LOCK = 8
const NEW = 9

async function codeOf(work: Promise<unknown>): Promise<string> {
  return work.then(
    () => 'answered',
    (error: unknown) => readErrorI18n(error)?.code ?? String(error),
  )
}

const NOT_READY = 'system.dashboards-not-ready'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a device the hub does not know yet', () => {
  const rights = { alice: { sees: [LAMP], unknown: [NEW] }, bob: { sees: [LAMP], unknown: [NEW] } }

  it('stops a create and an update, and nothing is written', async () => {
    const w = await world({ rights })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LAMP)]))
    w.changed.mockClear()
    // LOCK is hidden: known to be out of reach. Not known is told first, for nothing is settled.
    const content = doc('Mine', [tile('widget01', LAMP), tile('widget02', LOCK, NEW)])
    expect(await codeOf(w.service.create({ caller: ALICE, content }))).toBe(NOT_READY)
    expect(await codeOf(w.service.update({ caller: ALICE, id, baseRevision: 1, content }))).toBe(
      NOT_READY,
    )
    expect(await w.service.list({ caller: ALICE })).toMatchObject([{ id, revision: 1 }])
    expect(w.changed).not.toHaveBeenCalled()
  })

  it('stops a duplicate instead of dropping its widget from the copy', async () => {
    const known = await world({ rights: { alice: { sees: [LAMP, NEW] } } })
    const id = await make(known, ALICE, doc('Mine', [tile('widget01', NEW)]))
    const cold = known.restart({
      reachOf: () => () => ({
        sight: () => 'unknown',
        mayCommand: () => false,
        mayWatch: () => false,
        mayChart: () => false,
      }),
    })
    expect(await codeOf(cold.duplicate({ caller: ALICE, id, title: 'Copy' }))).toBe(NOT_READY)
    expect(await cold.list({ caller: ALICE })).toHaveLength(1)
  })
})

describe('the boot sweep', () => {
  async function owned(): Promise<World> {
    const w = await world()
    const id = await make(w, CAROL, doc('Hers', []))
    await w.share(id, 'bob', 'view')
    return w
  }
  const NOTHING = { dashboards: 0, grants: 0 }

  it('never sweeps on a user list that answers nobody', async () => {
    const w = await owned()
    expect(await w.service.sweepOrphans(async () => new Set())).toEqual(NOTHING)
    expect(await w.service.list({ caller: CAROL })).toHaveLength(1)
  })

  it('does not count an empty answer as one of the two reads', async () => {
    const w = await owned()
    const read = vi
      .fn()
      .mockResolvedValueOnce(new Set())
      .mockResolvedValue(new Set(['alice']))
    expect(await w.service.sweepOrphans(read)).toEqual(NOTHING)
    expect(await w.service.list({ caller: CAROL })).toHaveLength(1)
  })

  it.each([
    ['names the owner', new Set(['alice', 'carol'])],
    ['answers nobody', new Set<string>()],
  ])('keeps a dashboard when the second read %s', async (_what, second) => {
    const w = await owned()
    const read = vi
      .fn()
      .mockResolvedValueOnce(new Set(['alice']))
      .mockResolvedValueOnce(second)
    expect(await w.service.sweepOrphans(read)).toEqual(NOTHING)
    expect(read).toHaveBeenCalledTimes(2)
    expect(await w.service.list({ caller: CAROL })).toHaveLength(1)
  })

  it('keeps everything when the second read fails', async () => {
    const w = await owned()
    const read = vi
      .fn()
      .mockResolvedValueOnce(new Set(['alice']))
      .mockRejectedValueOnce(new Error('store down'))
    await expect(w.service.sweepOrphans(read)).rejects.toThrow('store down')
    expect(await w.service.list({ caller: CAROL })).toHaveLength(1)
  })

  it('takes a dashboard whose owner is missing from two reads', async () => {
    const w = await owned()
    const read = vi.fn(async () => new Set(['alice']))
    expect(await w.service.sweepOrphans(read)).toMatchObject({ dashboards: 1 })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('keeps the grants of a dashboard that one read missed', async () => {
    const w = await owned()
    vi.spyOn(w.rows, 'all').mockResolvedValueOnce([])
    expect(await w.service.sweepOrphans(async () => new Set(['carol']))).toEqual(NOTHING)
    expect(await w.sharing.grantsOfKind('dashboard')).toHaveLength(1)
  })
})

describe('who a change is announced to', () => {
  const heard = (w: World): readonly (readonly string[])[] =>
    w.changed.mock.calls.map(([change]) => [...change.people].toSorted())

  it('the owner and the people it is shared with, whoever writes', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'edit')
    await w.service.update({ caller: ROOT, id, baseRevision: 1, content: doc('Mine 2', []) })
    expect(heard(w)).toEqual([['alice'], ['alice', 'bob'], ['alice', 'bob']])
  })

  it('on a revoke and on a delete, those who could open it before', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'view')
    await w.share(id, 'carol', 'view')
    w.changed.mockClear()
    await w.service.grantWrite(id, () =>
      w.sharing.revoke(ALICE, { resource: { kind: 'dashboard', id }, userId: 'bob' }),
    )
    await w.service.delete({ caller: ALICE, id })
    expect(heard(w)).toEqual([
      ['alice', 'bob', 'carol'],
      ['alice', 'carol'],
    ])
  })
})

describe('a share that is stored', () => {
  it('is answered as stored when the dashboard cannot be read for the hint', async () => {
    const w = await world()
    const id = await make(w, CAROL, doc('Hers', []))
    w.changed.mockClear()
    vi.spyOn(w.rows, 'get').mockRejectedValueOnce(new Error('store down'))
    await expect(w.service.grantWrite(id, async () => 'stored')).resolves.toBe('stored')
    expect(w.changed).not.toHaveBeenCalled()
  })

  it('and a write that failed is still a failure', async () => {
    const w = await world()
    const id = await make(w, CAROL, doc('Hers', []))
    const refused = w.service.grantWrite(id, () => Promise.reject(new Error('no such person')))
    await expect(refused).rejects.toThrow('no such person')
  })
})

describe('the people noted for a hint', () => {
  it('are kept for as many events as the history holds; the oldest goes first', () => {
    const eventOf = (i: number): string => `noted-${i}`
    for (let i = 0; i <= MAX_RECENT_EVENTS; i += 1) noteDashboardEvent(eventOf(i), new Set(['ann']))
    expect(isDashboardEventFor(eventOf(0), 'ann')).toBe(false)
    expect(isDashboardEventFor(eventOf(1), 'ann')).toBe(true)
    expect(isDashboardEventFor(eventOf(MAX_RECENT_EVENTS), 'ann')).toBe(true)
  })
})

describe('how many dashboards', () => {
  it('one person owns at most the limit, made or copied; somebody else is not counted', async () => {
    const w = await world()
    const ids: string[] = []
    for (let i = 0; i < DASHBOARDS_PER_OWNER; i += 1) {
      ids.push(await make(w, ALICE, doc(`Mine ${i}`, [])))
    }
    const [id = ''] = ids
    const tooMany = {
      status: 'refused',
      code: 'invalid',
      message: expect.stringContaining(String(DASHBOARDS_PER_OWNER)),
    }
    expect(await w.service.create({ caller: ALICE, content: doc('More', []) })).toEqual(tooMany)
    expect(await w.service.duplicate({ caller: ALICE, id, title: 'Copy' })).toEqual(tooMany)
    await make(w, BOB, doc('Bob', []))
    await w.service.delete({ caller: ALICE, id })
    await make(w, ALICE, doc('Room again', []))

    // More than two pages of rows: a restart reads them all.
    const restarted = w.restart()
    await restarted.load()
    expect(await restarted.list({ caller: ALICE })).toHaveLength(DASHBOARDS_PER_OWNER)
    expect(await restarted.list({ caller: ROOT })).toHaveLength(DASHBOARDS_PER_OWNER + 1)
  })
})

describe('what is read', () => {
  it('a list and a count open no document', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    await w.share(id, 'bob', 'view')
    const reads = [vi.spyOn(w.rows, 'all'), vi.spyOn(w.rows, 'get'), vi.spyOn(w.rows, 'entry')]
    expect(await w.service.list({ caller: BOB })).toMatchObject([{ id, access: 'view' }])
    expect(await w.service.countForUser({ userId: 'alice' })).toEqual({ total: 1, shared: 1 })
    for (const read of reads) expect(read).not.toHaveBeenCalled()
  })

  it('a removed device opens only the dashboards that name it', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP, LOCK] } } })
    const named = await make(w, ALICE, doc('Lamp', [tile('widget01', LAMP)]))
    await make(w, ALICE, doc('Lock', [tile('widget01', LOCK)]))
    const all = vi.spyOn(w.rows, 'all')
    const get = vi.spyOn(w.rows, 'get')
    expect(await w.service.removeDevice(LAMP)).toBe(1)
    expect(all).not.toHaveBeenCalled()
    expect(get.mock.calls).toEqual([[named]])
  })
})

describe('an index that could not be read', () => {
  it('stays unloaded after a failed load: nobody opens anything, and a list is not "none"', async () => {
    const w = await world({ rights: { alice: { sees: [LAMP] } } })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', LAMP)]))
    const entries = vi.spyOn(w.rows, 'entries').mockRejectedValue(new Error('store down'))
    await w.service.load()
    expect(w.service.index.loaded).toBe(false)
    expect(w.service.index.accessOf('alice', id)).toBeNull()
    expect(await codeOf(w.service.list({ caller: ALICE }))).toBe(NOT_READY)
    expect(await codeOf(w.service.countForUser({ userId: 'alice' }))).toBe(NOT_READY)
    expect(await codeOf(w.service.removeDevice(LAMP))).toBe(NOT_READY)

    entries.mockRestore()
    expect(await w.service.list({ caller: ALICE })).toHaveLength(1)
    expect(w.service.index.accessOf('alice', id)).toBe('owner')
  })

  it('a dashboard it lost is not left out of a list, and is read again by the next one', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    const entry = vi.spyOn(w.rows, 'entry').mockRejectedValue(new Error('store down'))
    await w.service.update({ caller: ALICE, id, baseRevision: 1, content: doc('Mine 2', []) })
    expect(w.service.index.accessOf('alice', id)).toBeNull()
    expect(await codeOf(w.service.list({ caller: ALICE }))).toBe(NOT_READY)
    entry.mockRestore()
    expect(await w.service.list({ caller: ALICE })).toMatchObject([{ id, title: 'Mine 2' }])
  })
})

describe('the queue', () => {
  it('a write of the grants waits for the write before it', async () => {
    const w = await world()
    const id = await make(w, ALICE, doc('Mine', []))
    const order: string[] = []
    const kind = w.records.kind(dashboardRecordKinds.dashboards)
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(w.rows, 'put').mockImplementationOnce(async (data, ifRev) => {
      await held
      await kind.put({ id: data.id, data }, { ifRev })
      order.push('content')
    })
    const saved = w.service.update({
      caller: ALICE,
      id,
      baseRevision: 1,
      content: doc('Mine 2', []),
    })
    const granted = w.service.grantWrite(id, async () => {
      order.push('grant')
    })
    // Long enough for a write that does not wait to be done.
    await new Promise((resolve) => setTimeout(resolve, 50))
    release()
    await Promise.all([saved, granted])
    expect(order).toEqual(['content', 'grant'])
  })
})
