/**
 * The REAL node and package pickers over answered data (D637, D1138): the group
 * titles (the offline agents group named apart), the group order, and that
 * picking a row, a group's All and its None hand back the ids the old picker
 * did (a group's ids added at the end, the rest untouched).
 */
import type { NodeDirectory } from '@dominevo/types'
import type { System } from '@dominevo/sdk'
import { SystemProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { NodeScopePicker, PackagePicker } from '../scope-pickers'

const DIRECTORY: NodeDirectory = {
  complete: true,
  nodes: [
    { id: 'hub', name: 'Hub', isHub: true, isOnline: true },
    { id: 'agent-a', name: 'Garage agent', isHub: false, isOnline: true },
    { id: 'agent-b', name: 'Attic agent', isHub: false, isOnline: false },
    { id: 'agent-c', name: 'Cellar agent', isHub: false, isOnline: true },
  ],
}

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const system = {
    trpcClient: {
      nodes: { directory: { query: () => Promise.resolve(DIRECTORY) } },
      addons: {
        listPackages: {
          query: () =>
            Promise.resolve([
              { name: '@dominevo/addon-ai', version: '0.2.17' },
              { name: '@dominevo/addon-reolink', version: '1.4.0' },
            ]),
        },
      },
      deviceManager: { listSiteZones: { query: () => Promise.resolve([]) } },
    },
  } as unknown as System
  return render(
    <QueryClientProvider client={client}>
      <SystemProvider system={system}>{node}</SystemProvider>
    </QueryClientProvider>,
  )
}

function Owned({
  initial,
  seen,
  kind,
}: {
  readonly initial: readonly string[]
  readonly seen: (next: string[]) => void
  readonly kind: 'node' | 'package'
}) {
  const [value, setValue] = useState<readonly string[]>(initial)
  const onChange = (next: string[]): void => {
    seen(next)
    setValue(next)
  }
  return kind === 'node' ? (
    <NodeScopePicker value={value} onChange={onChange} />
  ) : (
    <PackagePicker value={value} onChange={onChange} />
  )
}

/** The group titles in list order, read from each group's "Select all in …" control. */
function headings(): string[] {
  return screen
    .getAllByRole('button', { name: /^Select all in / })
    .map((button) => (button.getAttribute('aria-label') ?? '').replace('Select all in ', ''))
}

describe('NodeScopePicker over a directory', () => {
  it('names the offline agents group apart and orders the groups', async () => {
    mount(<Owned kind="node" initial={[]} seen={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('Garage agent')).toBeTruthy())
    expect(headings()).toEqual(['Agents', 'Agents · offline', 'Hub'])
  })

  it('a row, a group All and a group None give the ids the old picker gave', async () => {
    const seen = vi.fn()
    mount(<Owned kind="node" initial={['hub']} seen={seen} />)
    await waitFor(() => expect(screen.getByText('Garage agent')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Select all in Agents' }))
    expect(seen).toHaveBeenLastCalledWith(['hub', 'agent-c', 'agent-a'])
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection in Agents' }))
    expect(seen).toHaveBeenLastCalledWith(['hub'])
    fireEvent.click(screen.getByRole('checkbox', { name: /Attic agent/ }))
    expect(seen).toHaveBeenLastCalledWith(['hub', 'agent-b'])
  })
})

describe('PackagePicker over the registry list', () => {
  it('groups the pinned update packages apart from the addons', async () => {
    mount(<Owned kind="package" initial={[]} seen={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('@dominevo/addon-ai')).toBeTruthy())
    expect(headings()).toEqual(['Addons', 'Server', 'Wrapper'])
  })

  it('a group All adds that group only', async () => {
    const seen = vi.fn()
    mount(<Owned kind="package" initial={[]} seen={seen} />)
    await waitFor(() => expect(screen.getByText('@dominevo/addon-ai')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Select all in Addons' }))
    expect(seen).toHaveBeenLastCalledWith(['@dominevo/addon-ai', '@dominevo/addon-reolink'])
  })
})
