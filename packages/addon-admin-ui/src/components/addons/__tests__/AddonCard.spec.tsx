import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AddonRowModel } from '../../../lib/addon-row-model'
import { normaliseAddon } from '../../../lib/addon-roster'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useAddonsRetryLoad: () => ({ mutate: vi.fn(), isPending: false }),
    useAddonsListJobs: () => ({ data: [] }),
    useEventStreamMap: () => ({ map: new Map(), values: [] }),
  }
})

import { AddonCard } from '../AddonCard'

function row(overrides: Partial<AddonRowModel> = {}): AddonRowModel {
  const addon = normaliseAddon({
    manifest: { id: 'a', name: 'Alpha', packageName: '@dominevo/addon-a', version: '1.0.0' },
    source: 'installed',
  })
  if (addon === null) throw new Error('fixture addon did not normalise')
  return {
    item: { key: 'a', addon },
    key: 'a',
    name: 'Alpha',
    packageName: '@dominevo/addon-a',
    version: '1.0.0',
    description: 'Does alpha things',
    update: '1.1.0',
    blocked: undefined,
    status: 'update',
    progress: null,
    nodes: { synced: 1, total: 2 },
    system: false,
    dev: false,
    section: 'updates',
    clusterStatus: undefined,
    ...overrides,
  }
}

describe('AddonCard', () => {
  it('opens the detail window from the card body', () => {
    const onOpen = vi.fn()
    render(<AddonCard row={row()} busy={false} onOpen={onOpen} onUpdate={vi.fn()} />)
    fireEvent.click(screen.getByTestId('addon-card-open-a'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('the Update button updates in place and never opens the window', () => {
    const onOpen = vi.fn()
    const onUpdate = vi.fn()
    render(<AddonCard row={row()} busy={false} onOpen={onOpen} onUpdate={onUpdate} />)
    fireEvent.click(screen.getByRole('button', { name: /update to 1\.1\.0/i }))
    expect(onUpdate).toHaveBeenCalledWith('1.1.0')
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows no Update button without an update, and the node count only for a cluster', () => {
    render(
      <AddonCard
        row={row({ update: undefined, status: 'ok', nodes: { synced: 1, total: 1 } })}
        busy={false}
        onOpen={vi.fn()}
        onUpdate={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: /update to/i })).toBeNull()
    expect(screen.queryByText(/nodes/)).toBeNull()
  })

  it('a bulk update in flight disables the Update button', () => {
    render(<AddonCard row={row()} busy onOpen={vi.fn()} onUpdate={vi.fn()} />)
    expect(screen.getByRole('button', { name: /update to/i })).toBeDisabled()
  })
})
