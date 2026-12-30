/** The app on a hub that goes away, answers late, or is used by somebody else at the same time. */
import type { System } from '@dominevo/sdk'
import type { AutomationWhen } from '@dominevo/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import { TRPCError } from '@trpc/server'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { gate } from '../../../../../sdk/src/__tests__/local-hub'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { HOME } from '../../__fixtures__/documents'
import { sendNow } from '../../admin/send-now'
import { type DashboardDraft, draftOf, draftReducer } from '../../model/draft'
import { createFakePort, type FakeDashboardsPort } from '../fake-port'
import { createHubPort } from '../hub-port'
import type { Dashboard, DashboardsPort } from '../port'
import { DashboardsPortContext, type SaveDraft, useSaveDraft } from '../use-dashboards'
import { DashboardsHub } from './dashboards-hub'

interface Browser {
  readonly system: System
  /** What the SDK said of the connection, in order. */
  readonly states: readonly string[]
  readonly port: DashboardsPort
  readonly editor: { readonly current: SaveDraft }
}

let fake: FakeDashboardsPort
let hub: DashboardsHub
let home: Dashboard
let systems: readonly System[] = []

/** One person at one browser, with an editor open. */
async function browserOf(userId: string): Promise<Browser> {
  const system = hub.open(userId)
  systems = [...systems, system]
  const states: string[] = []
  system.subscribeConnectionEvents((state) => states.push(state))
  await system.getMe()
  const port = createHubPort(() => system.trpcClient, sendNow)
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <DashboardsPortContext.Provider value={port}>{children}</DashboardsPortContext.Provider>
    </QueryClientProvider>
  )
  return {
    system,
    states,
    port,
    editor: renderHook(() => useSaveDraft(userId), { wrapper }).result,
  }
}

const renamed = (title: string, from: Dashboard = home): DashboardDraft =>
  draftReducer(draftOf(from), { type: 'rename', target: { kind: 'dashboard' }, title })
const save = ({ editor }: Browser, draft: DashboardDraft) => act(() => editor.current.save(draft))

async function stored(): Promise<Dashboard> {
  const read = await fake.get(home.id)
  if (read.status !== 'ok') throw new Error(read.status)
  return read.dashboard
}

/** Whatever was queued has been delivered before these are answered. */
async function hubIsBack({ system, states }: Browser): Promise<void> {
  await hub.comeBack()
  await vi.waitFor(() => expect(states.at(-1)).toBe('connected'))
  await system.getMe()
  await system.getMe()
  reportSdkConnectionState('connected')
}

async function hubGoes({ states }: Browser): Promise<void> {
  await hub.goAway()
  await vi.waitFor(() => expect(states.at(-1)).toBe('disconnected'))
  reportSdkConnectionState('disconnected')
}

beforeEach(async () => {
  vi.stubGlobal('WebSocket', WebSocket)
  vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
  reportSdkConnectionState('connected')
  fake = createFakePort({
    caller: 'alice',
    people: [
      { id: 'alice', admin: true },
      { id: 'bob', admin: true },
    ],
  })
  const made = await fake.create(HOME)
  if (made.status !== 'saved') throw new Error(made.code)
  home = made.dashboard
  hub = await DashboardsHub.start(fake)
})
afterEach(async () => {
  hub.answerGate?.open()
  cleanup()
  for (const system of systems) system.close()
  systems = []
  await hub.goAway()
  reportSdkConnectionState('connected')
  vi.unstubAllGlobals()
})

describe('a save while the hub is away', () => {
  it('ends at once, never runs when the hub is back, and can be asked again', async () => {
    const alice = await browserOf('alice')
    await hubGoes(alice)
    const draft = renamed('Mine')
    expect(await save(alice, draft)).toEqual({ status: 'failed', cause: { code: 'not-sent' } })
    await hubIsBack(alice)
    expect(hub.updates).toEqual([])
    expect((await stored()).revision).toBe(1)

    expect(await save(alice, draft)).toMatchObject({ status: 'saved', dashboard: { revision: 2 } })
    expect(hub.updates).toEqual(['Mine'])
  })

  it('asked again after somebody else saved is a conflict, not a save over it', async () => {
    const alice = await browserOf('alice')
    await hubGoes(alice)
    await save(alice, renamed('Mine'))
    // The very content that was never sent: nothing says that it was alice's.
    await fake.update({ id: home.id, baseRevision: 1, content: renamed('Mine').content })
    await hubIsBack(alice)
    expect(await save(alice, renamed('Mine and more'))).toMatchObject({
      status: 'conflict',
      current: { revision: 2 },
    })
  })
})

it('a save the hub made but could not answer is found again by the next one', async () => {
  const alice = await browserOf('alice')
  hub.answerGate = gate()
  const lost = alice.editor.current.save(renamed('Mine'))
  await vi.waitFor(() => expect(hub.updates).toEqual(['Mine']))
  await act(() => hubGoes(alice))
  expect(await act(() => lost)).toMatchObject({ status: 'failed', cause: { code: 'error' } })
  hub.answerGate = null
  await hubIsBack(alice)
  expect(await save(alice, renamed('Mine'))).toMatchObject({
    status: 'saved',
    dashboard: { revision: 2 },
  })
})

it('of two people who edit the same dashboard the second is told, and chooses', async () => {
  const alice = await browserOf('alice')
  const bob = await browserOf('bob')
  expect(await save(alice, renamed('Of Alice'))).toMatchObject({ status: 'saved' })
  const answer = await save(bob, renamed('Of Bob'))
  if (answer.status !== 'conflict') throw new Error(answer.status)
  expect(answer.current).toMatchObject({ updatedBy: 'alice', content: { title: 'Of Alice' } })
  expect((await stored()).content.title).toBe('Of Alice')

  const mine = draftReducer(renamed('Of Bob'), { type: 'keep-mine', current: answer.current })
  expect(await save(bob, mine)).toMatchObject({ status: 'saved', dashboard: { revision: 3 } })
  expect((await stored()).content.title).toBe('Of Bob')
})

describe('a hub that answers with an error', () => {
  it.each([
    ['FORBIDDEN', { code: 'no-access' }],
    ['INTERNAL_SERVER_ERROR', { code: 'hub-error', message: 'the disk is full' }],
  ] as const)('%s is not a hub that did not answer', async (code, cause) => {
    const alice = await browserOf('alice')
    hub.failure = new TRPCError({ code, message: 'the disk is full' })
    expect(await save(alice, renamed('Mine'))).toEqual({ status: 'failed', cause })
    await expect(alice.port.list()).rejects.toThrow('the disk is full')
  })
})

it('asks the hub who may be named and what a condition is', async () => {
  const { port } = await browserOf('alice')
  const people = [expect.objectContaining({ userId: 'alice', isOwner: true })]
  expect(await port.listPeople(home.id)).toEqual({ status: 'ok', people })
  const when: AutomationWhen = { kind: 'device-fault-is', deviceId: 101, codes: [] }
  expect(await port.judgeConditions([{ widgetId: 'camentry', when }])).toEqual([
    { widgetId: 'camentry', verdict: 'unknown' },
  ])
})
