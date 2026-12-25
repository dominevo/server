import { DASHBOARD_BOUNDS } from '@dominevo/types/client'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HOME } from '../../__fixtures__/documents'
import {
  type DashboardDraft,
  type DraftAction,
  draftOf,
  draftReducer,
  isDirty,
} from '../../model/draft'
import { createFakePort } from '../fake-port'
import type {
  Dashboard,
  DashboardRefused,
  DashboardsPort,
  DashboardUpdate,
  DashboardUpdateAnswer,
} from '../port'
import {
  DashboardsPortContext,
  type SaveDraftOutcome,
  useDashboard,
  useDashboardList,
  useDashboardToEdit,
  useSaveDraft,
} from '../use-dashboards'

const rename = (title: string): DraftAction => ({
  type: 'rename',
  target: { kind: 'dashboard' },
  title,
})

const newClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

/** One editor of the app `client` belongs to. */
function openEditor(port: DashboardsPort, client: QueryClient, caller = 'alice') {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <DashboardsPortContext.Provider value={port}>{children}</DashboardsPortContext.Provider>
    </QueryClientProvider>
  )
  return renderHook(
    () => ({
      save: useSaveDraft(caller),
      list: useDashboardList(caller),
      one: useDashboard(caller, 'dash1'),
    }),
    { wrapper },
  )
}

const mount = (port: DashboardsPort) => openEditor(port, newClient()).result

describe('useSaveDraft', () => {
  let port: DashboardsPort
  let home: Dashboard
  let draft: DashboardDraft

  beforeEach(async () => {
    port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
    const made = await port.create(HOME)
    if (made.status !== 'saved') throw new Error(made.code)
    home = made.dashboard
    draft = draftReducer(draftOf(home), rename('Mine'))
  })

  async function save(over: Partial<DashboardsPort>, sent = draft): Promise<SaveDraftOutcome> {
    const hook = mount({ ...port, ...over })
    return act(() => hook.current.save.save(sent))
  }

  it('sends nothing before a save, then the draft once', async () => {
    const update = vi.fn(port.update)
    const hook = mount({ ...port, update })
    await waitFor(() => expect(hook.current.one.data?.status).toBe('ok'))
    expect(update).not.toHaveBeenCalled()

    const outcome = await act(() => hook.current.save.save(draft))
    expect(update.mock.calls).toEqual([[{ id: home.id, baseRevision: 1, content: draft.content }]])
    if (outcome.status !== 'saved') throw new Error(outcome.status)
    const after = draftReducer(draft, { type: 'saved', dashboard: outcome.dashboard })
    expect([after.revision, isDirty(after)]).toEqual([2, false])
    await waitFor(() => expect(hook.current.list.data?.[0]?.title).toBe('Mine'))
    expect(hook.current.one.data).toEqual({ status: 'ok', dashboard: outcome.dashboard })
  })

  it('a conflict writes nothing; "keep mine" saves over it, "reload" takes theirs', async () => {
    await port.update({ id: home.id, baseRevision: 1, content: { ...HOME, title: 'Theirs' } })
    const outcome = await save({})
    if (outcome.status !== 'conflict') throw new Error(outcome.status)
    expect(outcome.current).toMatchObject({ revision: 2, content: { title: 'Theirs' } })

    const reloaded = draftReducer(draft, { type: 'reload', dashboard: outcome.current })
    expect([reloaded.content.title, isDirty(reloaded)]).toEqual(['Theirs', false])

    const mine = draftReducer(draft, { type: 'keep-mine', current: outcome.current })
    expect(await save({}, mine)).toMatchObject({
      status: 'saved',
      dashboard: { revision: 3, content: { title: 'Mine' } },
    })
  })

  it.each<DashboardRefused>([
    { status: 'refused', code: 'not-allowed' },
    { status: 'refused', code: 'invalid', message: 'too new' },
    { status: 'refused', code: 'device-not-visible', deviceIds: [7] },
    { status: 'refused', code: 'device-not-allowed', deviceIds: [7, 8] },
  ])('carries the refusal of the hub as it is: $code', async (refusal) => {
    expect(await save({ update: async () => refusal })).toEqual(refusal)
  })

  it('leaves the bounds to the hub, which may be newer than the page', async () => {
    const update = vi.fn(port.update)
    const tooLong = draftReducer(draft, rename('x'.repeat(DASHBOARD_BOUNDS.titleLength + 1)))
    expect(await save({ update }, tooLong)).toEqual({
      status: 'refused',
      code: 'invalid',
      message: 'the dashboard has a title over 120 characters',
    })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('a call that fails, and a dashboard that is gone, are failures with their cause', async () => {
    expect(await save({ update: () => Promise.reject(new Error('network down')) })).toEqual({
      status: 'failed',
      cause: { code: 'error', message: 'network down' },
    })
    expect(await save({ update: async () => ({ status: 'not-found' }) })).toEqual({
      status: 'failed',
      cause: { code: 'not-found' },
    })
  })

  it('a hub that does not know its devices yet is its own cause', async () => {
    const notReady = Object.assign(new Error('starting'), {
      data: { i18n: { code: 'system.dashboards-not-ready' } },
    })
    expect(await save({ update: () => Promise.reject(notReady) })).toEqual({
      status: 'failed',
      cause: { code: 'not-ready' },
    })
  })

  it('answers while the browser believes it is offline, instead of waiting', async () => {
    onlineManager.setOnline(false)
    try {
      expect(await save({})).toMatchObject({ status: 'saved' })
    } finally {
      onlineManager.setOnline(true)
    }
  })
})

/** An update that waits: each call to `release` lets the oldest waiting one through. */
function heldUpdate(update: DashboardsPort['update']) {
  const held: (() => void)[] = []
  return {
    update: vi.fn(async (sent: DashboardUpdate) => {
      await new Promise<void>((resolve) => held.push(resolve))
      return update(sent)
    }),
    release: () => held.shift()?.(),
  }
}

describe('a save whose answer is lost', () => {
  /** `lost` are the calls whose answer never arrives, the first being 1. */
  const lossy = (port: DashboardsPort, lost: readonly number[]): DashboardsPort => {
    let calls = 0
    return {
      ...port,
      update: async (sent) => {
        calls += 1
        const call = calls
        const answer = await port.update(sent)
        if (lost.includes(call)) throw new Error('connection reset')
        return answer
      },
    }
  }

  async function setup(...lost: number[]) {
    const port = createFakePort({
      caller: 'alice',
      people: [
        { id: 'alice', admin: true },
        { id: 'bob', admin: true },
      ],
    })
    const made = await port.create(HOME)
    if (made.status !== 'saved') throw new Error(made.code)
    const hook = mount(lossy(port, lost.length > 0 ? lost : [1]))
    const save = (draft: DashboardDraft): Promise<SaveDraftOutcome> =>
      act(() => hook.current.save.save(draft))
    return { port, save, mine: draftReducer(draftOf(made.dashboard), rename('Mine')) }
  }

  it('is recognised by the retry: saved, at the revision it got', async () => {
    const { save, mine } = await setup()
    expect(await save(mine)).toMatchObject({ status: 'failed', cause: { code: 'error' } })
    expect(await save(mine)).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
  })

  it.each([
    ['one answer lost', [1]],
    ['the answer of the retry lost too', [1, 2]],
  ])('what was typed since is saved over it: %s', async (_name, lost) => {
    const { port, save, mine } = await setup(...lost)
    const later = draftReducer(mine, rename('Later'))
    await save(mine)
    if (lost.length > 1) await save(later)
    const outcome = await save(later)
    if (outcome.status !== 'saved') throw new Error(outcome.status)
    expect(outcome.dashboard).toMatchObject({ revision: 3, content: { title: 'Later' } })
    expect(isDirty(draftReducer(later, { type: 'saved', dashboard: outcome.dashboard }))).toBe(
      false,
    )
    expect(await port.get(mine.id)).toMatchObject({ dashboard: { content: { title: 'Later' } } })
  })

  it('is still recognised when the save over it is lost or refused in turn', async () => {
    const { save, mine } = await setup(1, 3)
    const later = draftReducer(mine, rename('Later'))
    await save(mine)
    expect(await save(later)).toMatchObject({ status: 'failed' })
    expect(await save(later)).toMatchObject({ status: 'saved', dashboard: { revision: 3 } })

    const other = await setup()
    const tooLong = draftReducer(other.mine, rename('x'.repeat(DASHBOARD_BOUNDS.titleLength + 1)))
    await other.save(other.mine)
    expect(await other.save(tooLong)).toMatchObject({ status: 'refused', code: 'invalid' })
    expect(await other.save(later)).toMatchObject({ status: 'saved', dashboard: { revision: 3 } })
  })

  it('stays a conflict when somebody else saved, even the same content', async () => {
    const { port, mine } = await setup()
    const failing = mount({
      ...port,
      update: vi.fn(port.update).mockRejectedValueOnce(new Error('network down')),
    })
    await act(() => failing.current.save.save(mine))
    await port.as('bob').update({ id: mine.id, baseRevision: 1, content: mine.content })
    expect(await act(() => failing.current.save.save(mine))).toMatchObject({ status: 'conflict' })
  })

  it('stays a conflict when the caller saved something else, in another window', async () => {
    const { port, save, mine } = await setup()
    await save(mine)
    await port.update({ id: mine.id, baseRevision: 2, content: { ...HOME, title: 'Window' } })
    expect(await save(mine)).toMatchObject({ status: 'conflict', current: { revision: 3 } })
  })

  it('a conflict on content that was never sent before is a conflict', async () => {
    const { port, mine } = await setup()
    await port.update({ id: mine.id, baseRevision: 1, content: mine.content })
    const hook = mount(port)
    expect(await act(() => hook.current.save.save(mine))).toMatchObject({ status: 'conflict' })
  })
})

describe('a save asked while another runs', () => {
  async function setup() {
    const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
    const made = await port.create(HOME)
    if (made.status !== 'saved') throw new Error(made.code)
    const held = heldUpdate(port.update)
    const hook = mount({ ...port, update: held.update })
    const base = draftOf(made.dashboard)
    const saveAll = (...titles: string[]): Promise<SaveDraftOutcome[]> =>
      Promise.all(titles.map((title) => hook.current.save.save(draftReducer(base, rename(title)))))
    return { port, held, hook, base, saveAll }
  }

  it('runs once after it, from the new revision, with the newest draft', async () => {
    const { held, hook, saveAll } = await setup()
    const outcomes = saveAll('One', 'Two', 'Three')
    await waitFor(() => expect(hook.current.save.saving).toBe(true))
    expect(held.update).toHaveBeenCalledTimes(1)
    held.release()
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(2))
    expect(hook.current.save.saving).toBe(true)
    held.release()
    const [one, two, three] = await outcomes
    expect(one).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
    expect(three).toMatchObject({
      status: 'saved',
      dashboard: { revision: 3, content: { title: 'Three' } },
    })
    expect(two).toEqual(three)
    expect(held.update).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(hook.current.save.saving).toBe(false))
  })

  it('a third one waits for the second', async () => {
    const { held, saveAll } = await setup()
    const first = saveAll('One', 'Two')
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(1))
    held.release()
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(2))
    const last = saveAll('Three')
    held.release()
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(3))
    held.release()
    await first
    expect(await last).toMatchObject([{ status: 'saved', dashboard: { revision: 4 } }])
  })

  it.each<readonly [string, DashboardUpdateAnswer | Error, string]>([
    ['refusal', { status: 'refused', code: 'not-allowed' }, 'refused'],
    ['missing dashboard', { status: 'not-found' }, 'failed'],
    ['failure', new Error('network down'), 'failed'],
  ])('does not run after a %s, and gets the same answer', async (_name, answer, status) => {
    const { held, saveAll } = await setup()
    held.update.mockImplementationOnce(async () => {
      if (answer instanceof Error) throw answer
      return answer
    })
    expect(await act(() => saveAll('One', 'Two'))).toMatchObject([{ status }, { status }])
    expect(held.update).toHaveBeenCalledTimes(1)
  })

  it('does not run after a conflict', async () => {
    const { port, held, base, saveAll } = await setup()
    await port.update({ id: base.id, baseRevision: 1, content: { ...HOME, title: 'Theirs' } })
    const outcomes = saveAll('One', 'Two')
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(1))
    held.release()
    expect(await outcomes).toMatchObject([{ status: 'conflict' }, { status: 'conflict' }])
    expect(held.update).toHaveBeenCalledTimes(1)
  })
})

describe('saves of several editors of one app', () => {
  async function setup() {
    const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
    const made = [await port.create(HOME), await port.create(HOME)]
    const drafts = made.map((answer) => {
      if (answer.status !== 'saved') throw new Error(answer.code)
      return draftReducer(draftOf(answer.dashboard), rename('Mine'))
    })
    const [home, garden] = drafts
    if (!home || !garden) throw new Error('two dashboards are needed')
    return { port, home, garden, client: newClient() }
  }

  /** One save of `home` held at the hub; `first` is its answer. */
  async function duringSave() {
    const { port, home, client } = await setup()
    const held = heldUpdate(port.update)
    const app = { ...port, update: held.update }
    const left = openEditor(app, client)
    const first = left.result.current.save.save(home)
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(1))
    return { port, app, home, client, held, left, first }
  }

  it('an editor left during a save and opened again is saving until that one ends', async () => {
    const { app, client, held, left, first } = await duringSave()
    left.unmount()
    const { result } = openEditor(app, client)
    expect(result.current.save.saving).toBe(true)
    held.release()
    expect(await first).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
    await waitFor(() => expect(result.current.save.saving).toBe(false))
  })

  it('a draft of another editor never goes over what it has not seen: conflict', async () => {
    const { port, app, home, client, held, left, first } = await duringSave()
    const other = openEditor(app, client)
    const theirs = other.result.current.save.save(draftReducer(home, rename('Other')))
    const own = left.result.current.save.save(draftReducer(home, rename('Own')))
    held.release()
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(2))
    held.release()
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(3))
    held.release()
    expect(await first).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
    expect(await theirs).toMatchObject({ status: 'conflict', current: { revision: 2 } })
    expect(await own).toMatchObject({ status: 'saved', dashboard: { revision: 3 } })
    expect(await port.get(home.id)).toMatchObject({ dashboard: { content: { title: 'Own' } } })
  })

  it('a save that failed answers the same editor only; the other one is sent', async () => {
    const { app, home, client, held, left, first } = await duringSave()
    const other = openEditor(app, client)
    const own = left.result.current.save.save(draftReducer(home, rename('Own')))
    const theirs = other.result.current.save.save(draftReducer(home, rename('Other')))
    held.update.mockResolvedValueOnce({ status: 'refused', code: 'not-allowed' })
    held.release()
    expect(await first).toMatchObject({ status: 'saved' })
    expect(await own).toMatchObject({ status: 'refused' })
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(3))
    held.release()
    expect(await theirs).toMatchObject({ status: 'conflict' })
  })

  it('a lost save of another editor is a conflict, and its own editor still knows it', async () => {
    const { port, home, client } = await setup()
    const update = vi.fn(port.update).mockImplementationOnce(async (sent) => {
      await port.update(sent)
      throw new Error('connection reset')
    })
    const app = { ...port, update }
    const own = openEditor(app, client).result
    const other = openEditor(app, client).result
    await act(() => own.current.save.save(home))
    const theirs = draftReducer(home, rename('Other'))
    expect(await act(() => other.current.save.save(theirs))).toMatchObject({ status: 'conflict' })
    const later = draftReducer(home, rename('Later'))
    expect(await act(() => own.current.save.save(later))).toMatchObject({
      status: 'saved',
      dashboard: { revision: 3 },
    })
  })

  it('an editor opened after a lost answer still recognises that save', async () => {
    const { port, home, client } = await setup()
    const update = vi.fn(port.update).mockImplementationOnce(async (sent) => {
      await port.update(sent)
      throw new Error('connection reset')
    })
    const app = { ...port, update }
    const left = openEditor(app, client)
    await act(() => left.result.current.save.save(home))
    left.unmount()
    const { result } = openEditor(app, client)
    expect(await act(() => result.current.save.save(home))).toMatchObject({
      status: 'saved',
      dashboard: { revision: 2 },
    })
  })

  it('is saving while any save runs, whichever dashboard was asked last', async () => {
    const { port, home, garden, client } = await setup()
    const held = heldUpdate(port.update)
    const update: DashboardsPort['update'] = (sent) =>
      sent.id === home.id ? held.update(sent) : port.update(sent)
    const { result } = openEditor({ ...port, update }, client)
    const slow = result.current.save.save(home)
    expect(await act(() => result.current.save.save(garden))).toMatchObject({ status: 'saved' })
    // What the save of the garden changed is told in a later task: only then is `saving` settled.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)))
    expect(result.current.save.saving).toBe(true)
    held.release()
    await act(() => slow)
    await waitFor(() => expect(result.current.save.saving).toBe(false))
  })

  it('what one person read is never shown to the next', async () => {
    const { port, client } = await setup()
    const alice = openEditor(port, client)
    await waitFor(() => expect(alice.result.current.list.data).toHaveLength(2))
    await waitFor(() => expect(alice.result.current.one.data?.status).toBe('ok'))
    alice.unmount()
    const bob = openEditor(port, client, 'bob')
    expect(bob.result.current.list.data).toBeUndefined()
    expect(bob.result.current.one.data).toBeUndefined()
  })
})

describe('what is read after a save', () => {
  async function setup() {
    const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
    const made = await port.create(HOME)
    if (made.status !== 'saved') throw new Error(made.code)
    return { port, mine: draftReducer(draftOf(made.dashboard), rename('Mine')) }
  }

  it('is not overwritten by older reads that end later, the first ones included', async () => {
    const { port, mine } = await setup()
    const old = { one: await port.get(mine.id), list: await port.list() }
    const late: (() => void)[] = []
    const lateOnce = <T,>(value: T): Promise<T> =>
      new Promise((resolve) => late.push(() => resolve(value)))
    const hook = mount({
      ...port,
      get: vi.fn(port.get).mockImplementationOnce(() => lateOnce(old.one)),
      list: vi.fn(port.list).mockImplementationOnce(() => lateOnce(old.list)),
    })
    await waitFor(() => expect(late).toHaveLength(2))
    await act(() => hook.current.save.save(mine))
    await act(async () => late.forEach((finish) => finish()))
    await waitFor(() => expect(hook.current.list.data?.[0]?.title).toBe('Mine'))
    expect(hook.current.one.data).toMatchObject({ dashboard: { revision: 2 } })
  })

  it('is the current one after a conflict, the draft untouched', async () => {
    const { port, mine } = await setup()
    const hook = mount(port)
    await waitFor(() => expect(hook.current.one.data?.status).toBe('ok'))
    await port.update({ id: mine.id, baseRevision: 1, content: { ...HOME, title: 'Theirs' } })
    const before = structuredClone(mine)
    await act(() => hook.current.save.save(mine))
    await waitFor(() =>
      expect(hook.current.one.data).toMatchObject({
        dashboard: { revision: 2, content: { title: 'Theirs' } },
      }),
    )
    expect(mine).toEqual(before)
  })
})

describe('what is read after a save that failed', () => {
  it('is what the hub holds, the lost save included', async () => {
    const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
    const made = await port.create(HOME)
    if (made.status !== 'saved') throw new Error(made.code)
    const hook = mount({
      ...port,
      update: async (sent) => {
        await port.update(sent)
        throw new Error('connection reset')
      },
    })
    await waitFor(() => expect(hook.current.one.data?.status).toBe('ok'))
    await waitFor(() => expect(hook.current.list.data).toHaveLength(1))
    await act(() => hook.current.save.save(draftReducer(draftOf(made.dashboard), rename('Mine'))))
    await waitFor(() =>
      expect(hook.current.one.data).toMatchObject({ dashboard: { content: { title: 'Mine' } } }),
    )
    await waitFor(() => expect(hook.current.list.data?.[0]?.title).toBe('Mine'))
  })
})

describe('the dashboard an editor starts from', () => {
  function openStart(port: DashboardsPort, client: QueryClient) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <DashboardsPortContext.Provider value={port}>{children}</DashboardsPortContext.Provider>
      </QueryClientProvider>
    )
    return renderHook(() => useDashboardToEdit('alice', 'dash1'), { wrapper }).result
  }

  async function setup() {
    const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
    const made = await port.create(HOME)
    if (made.status !== 'saved') throw new Error(made.code)
    return { port, mine: draftReducer(draftOf(made.dashboard), rename('Mine')) }
  }

  it('waits for a save still running, and is then what that save wrote', async () => {
    const { port, mine } = await setup()
    const held = heldUpdate(port.update)
    const app = { ...port, update: held.update }
    const client = newClient()
    const left = openEditor(app, client)
    await waitFor(() => expect(left.result.current.one.data?.status).toBe('ok'))
    const saved = left.result.current.save.save(mine)
    await waitFor(() => expect(held.update).toHaveBeenCalledTimes(1))
    left.unmount()

    const start = openStart(app, client)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
    expect(start.current).toEqual({ status: 'waiting' })
    held.release()
    await act(() => saved)
    await waitFor(() =>
      expect(start.current).toMatchObject({
        status: 'ready',
        dashboard: { revision: 2, content: { title: 'Mine' } },
      }),
    )
  })

  it('waits for the read, and says when there is none to edit', async () => {
    const { port } = await setup()
    const start = openStart(port, newClient())
    expect(start.current).toEqual({ status: 'waiting' })
    await waitFor(() => expect(start.current).toMatchObject({ status: 'ready' }))
    const gone = openStart({ ...port, get: async () => ({ status: 'not-found' }) }, newClient())
    await waitFor(() => expect(gone.current).toEqual({ status: 'none' }))
    const failing = openStart({ ...port, get: () => Promise.reject(new Error('no')) }, newClient())
    await waitFor(() => expect(failing.current).toEqual({ status: 'none' }))
  })
})

describe('reading', () => {
  it('a failed read is an error, never an empty list', async () => {
    const port = createFakePort({ caller: 'alice', people: [{ id: 'alice' }] })
    const hook = mount({ ...port, list: () => Promise.reject(new Error('network down')) })
    await waitFor(() => expect(hook.current.list.isError).toBe(true))
    expect(hook.current.list.data).toBeUndefined()
    await waitFor(() => expect(hook.current.one.data).toEqual({ status: 'not-found' }))
  })

  it('reads while the browser believes it is offline', async () => {
    onlineManager.setOnline(false)
    try {
      const hook = mount(createFakePort({ caller: 'alice', people: [{ id: 'alice' }] }))
      await waitFor(() => expect(hook.current.list.data).toEqual([]))
      await waitFor(() => expect(hook.current.one.data).toEqual({ status: 'not-found' }))
    } finally {
      onlineManager.setOnline(true)
    }
  })
})
