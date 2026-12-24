import { type DashboardContent, DASHBOARD_BOUNDS } from '@dominevo/types/client'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { at, HOME, HOME_PAGE, pos } from '../../__fixtures__/documents'
import {
  type DashboardDraft,
  type DraftAction,
  draftOf,
  draftReducer,
  isDirty,
} from '../../model/draft'
import { createFakePort } from '../fake-port'
import type { Dashboard, DashboardRefused, DashboardsPort } from '../port'
import {
  DashboardsPortContext,
  type SaveDraftOutcome,
  useDashboard,
  useDashboardList,
  useSaveDraft,
} from '../use-dashboards'

const rename = (title: string): DraftAction => ({
  type: 'rename',
  target: { kind: 'dashboard' },
  title,
})

function mount(port: DashboardsPort) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <DashboardsPortContext.Provider value={port}>{children}</DashboardsPortContext.Provider>
    </QueryClientProvider>
  )
  return renderHook(
    () => ({ save: useSaveDraft(), list: useDashboardList(), one: useDashboard('dash1') }),
    { wrapper },
  ).result
}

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

  it('reports a document over a limit without calling the hub', async () => {
    const update = vi.fn(port.update)
    const tooLow = at('tilelamp', 0, DASHBOARD_BOUNDS.gridRows, 2, 1)
    const content: DashboardContent = {
      ...HOME,
      pages: [
        {
          ...HOME_PAGE,
          sections: HOME_PAGE.sections.slice(1),
          layouts: { phone: { sections: [pos('hallway1', 0, 0, 4, tooLow)] } },
        },
      ],
    }
    expect(await save({ update }, { ...draft, content })).toEqual({
      status: 'refused',
      code: 'invalid',
      message: 'widget "tilelamp" goes past row 10000',
    })
    expect(update).not.toHaveBeenCalled()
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

  it('answers while the browser believes it is offline, instead of waiting', async () => {
    onlineManager.setOnline(false)
    try {
      expect(await save({})).toMatchObject({ status: 'saved' })
    } finally {
      onlineManager.setOnline(true)
    }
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
})
