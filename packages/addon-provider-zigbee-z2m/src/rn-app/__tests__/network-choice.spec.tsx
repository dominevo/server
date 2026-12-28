/** @vitest-environment jsdom */
/** The app reopens on the network the person picked (planning#1685). */
import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MeshPageNetwork } from '@dominevo/types'

interface Shown {
  readonly networkId: string
  readonly onPick: (id: string) => void
}
const host = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  readStored: null as (() => Promise<string | null>) | null,
  networks: undefined as readonly MeshPageNetwork[] | undefined,
  error: null as string | null,
  /** The networks drawn, in order. */
  drawn: [] as string[],
  app: null as Shown | null,
}))
const storage = {
  ready: true,
  getItem: async (key: string) =>
    host.readStored === null ? (host.stored.get(key) ?? null) : host.readStored(),
  setItem: async (key: string, value: string) => void host.stored.set(key, value),
  removeItem: async () => undefined,
}
vi.mock('react-native', () => ({ StyleSheet: { create: <T,>(s: T): T => s } }))
vi.mock('@dominevo/viewer-kit', () => ({
  EmptyState: () => React.createElement('p'),
  SkeletonBox: () => React.createElement('hr'),
  useKitStorage: () => storage,
}))
vi.mock('../NetworkApp.js', () => ({
  NetworkApp: (p: Shown) => {
    React.useState(() => host.drawn.push(p.networkId))
    host.app = p
    return null
  },
}))
vi.mock('../Z2mPage.js', () => ({
  Z2mPage: (p: { readonly children?: React.ReactNode }) => p.children,
}))
vi.mock('../use-mesh.js', () => ({
  useMeshApi: () => null,
  useMeshNetworks: () => ({
    networks: host.networks,
    error: host.error,
    reload: () => undefined,
  }),
}))
vi.mock('../use-z2m-t.js', () => ({ useZ2mT: () => (key: string) => key }))

import { Z2mPluginApp } from '../Z2mPluginApp.js'

const network = (id: string, connected = true): MeshPageNetwork => ({ id, name: id, connected })
const app = <Z2mPluginApp appId="z2m" initialPath="/" />
let view: ReturnType<typeof render>
const open = async (): Promise<void> => {
  await act(async () => {
    view = render(app)
  })
}
const pick = (id: string): Promise<void> => act(async () => host.app?.onPick(id))

beforeEach(() => {
  host.stored.clear()
  Object.assign(host, {
    readStored: null,
    networks: [network('n1'), network('n2')],
    error: null,
    drawn: [],
    app: null,
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the Zigbee network that was picked', () => {
  it('is stored when it is picked and shown at the next opening, never after the default', async () => {
    await open()
    expect(host.drawn).toEqual(['n1'])
    await pick('n2')
    expect([...host.stored.values()]).toEqual(['n2'])
    cleanup()
    host.drawn = []
    await open()
    expect(host.drawn).toEqual(['n2'])
  })

  it('that is no longer in the list gives way to the default and stays stored', async () => {
    await open()
    await pick('n2')
    cleanup()
    Object.assign(host, { networks: [network('n1', false), network('n3')], drawn: [] })
    await open()
    expect(host.drawn).toEqual(['n3'])
    expect([...host.stored.values()]).toEqual(['n2'])
  })

  it('stays stored when the list could not be read, and is shown once it is', async () => {
    await open()
    await pick('n2')
    cleanup()
    Object.assign(host, { networks: undefined, error: 'offline', drawn: [] })
    await open()
    expect(host.drawn).toEqual([])
    expect([...host.stored.values()]).toEqual(['n2'])
    Object.assign(host, { networks: [network('n1'), network('n2')], error: null })
    await act(async () => view.rerender(<Z2mPluginApp appId="z2m" initialPath="/" />))
    expect(host.drawn).toEqual(['n2'])
  })

  it('is not waited for with a single network', async () => {
    host.networks = [network('n1')]
    host.readStored = () => new Promise(() => undefined)
    await open()
    expect(host.drawn).toEqual(['n1'])
  })

  it('is waited for no longer than a second, and a late answer does not move the person', async () => {
    let give: (value: string) => void = () => undefined
    host.readStored = () => new Promise((resolve) => (give = resolve))
    vi.useFakeTimers()
    view = render(app)
    await act(() => vi.advanceTimersByTimeAsync(900))
    expect(host.drawn).toEqual([])
    expect(view.container.querySelector('hr')).not.toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(host.drawn).toEqual(['n1'])
    await act(async () => give('n2'))
    expect(host.drawn).toEqual(['n1'])
  })

  it('that cannot be read gives way to the default', async () => {
    host.readStored = () => Promise.reject(new Error('locked'))
    await open()
    expect(host.drawn).toEqual(['n1'])
  })
})
