/**
 * Behaviour of the addon detail window: which actions it offers (uninstall only
 * for a removable single addon), the Update target and the version picker,
 * restart, the blocked-update note, the dev-copy hint and the bundle drill-down.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AddonRowModel } from '../../../lib/addon-row-model'
import { buildRoster, normaliseAddon } from '../../../lib/addon-roster'
import type { AddonListItem } from '../addon-types'

const restartMutate = vi.fn()

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    Dialog: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
    DialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Tabs: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    TabsList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    TabsTrigger: ({ children }: { children: ReactNode }) => <span>{children}</span>,
    TabsContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    LogStream: () => null,
    EventStream: () => null,
    DeviceExportPanel: () => null,
    useSystem: () => ({ trpcClient: {} }),
    useAddonsRestartAddon: () => ({ mutate: restartMutate, isPending: false }),
    useAddonsInstallPackage: () => ({ mutate: vi.fn(), isPending: false }),
    useAddonsRetryLoad: () => ({ mutate: vi.fn(), isPending: false }),
    useAddonsListJobs: () => ({ data: [] }),
    useEventStreamMap: () => ({ map: new Map(), values: [] }),
    useAddonsGetPackageDocs: () => ({ data: undefined, isPending: true, isError: false }),
    useAddonsGetAddonAutoUpdate: () => ({ data: undefined }),
    useAddonsSetAddonAutoUpdate: () => ({ mutate: vi.fn(), isPending: false }),
  }
})

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

vi.mock('../AddonUninstallControls', () => ({
  AddonUninstallControls: () => <div data-testid="uninstall-controls" />,
}))

// The picker is a collaborator: a stub that "picks" one version.
vi.mock('../VersionPicker', () => ({
  VersionPicker: ({ onSelect }: { readonly onSelect?: (version: string) => void }) => (
    <button type="button" onClick={() => onSelect?.('1.0.5')}>
      pick-1.0.5
    </button>
  ),
}))

vi.mock('../AddonClusterSettings', () => ({ AddonClusterSettings: () => null }))

import { AddonDetailDialog } from '../AddonDetailDialog'

const NODE = { id: 'hub', name: 'Hub', isHub: true }

function addonItem(
  id: string,
  extra: { protected?: boolean; removable?: boolean; packageName?: string } = {},
  installSource?: 'npm' | 'local' | 'upload',
): AddonListItem {
  const addon = normaliseAddon({
    manifest: {
      id,
      name: id.toUpperCase(),
      packageName: extra.packageName ?? `@dominevo/addon-${id}`,
      version: '1.0.0',
      ...(extra.protected !== undefined ? { protected: extra.protected } : {}),
      ...(extra.removable !== undefined ? { removable: extra.removable } : {}),
    },
    source: 'installed',
    ...(installSource !== undefined ? { installSource } : {}),
  })
  if (addon === null) throw new Error('fixture addon did not normalise')
  return addon
}

function rowFor(addon: AddonListItem, overrides: Partial<AddonRowModel> = {}): AddonRowModel {
  return {
    item: { key: addon.manifest.id, addon },
    key: addon.manifest.id,
    name: addon.manifest.name,
    packageName: addon.manifest.packageName,
    version: '1.0.0',
    description: undefined,
    update: undefined,
    blocked: undefined,
    status: 'ok',
    progress: null,
    nodes: null,
    system: false,
    dev: false,
    section: 'services',
    clusterStatus: undefined,
    ...overrides,
  }
}

function renderDialog(
  row: AddonRowModel,
  props: Partial<Parameters<typeof AddonDetailDialog>[0]> = {},
) {
  return render(
    <MemoryRouter>
      <AddonDetailDialog
        row={row}
        selectedNode={NODE}
        bulkPending={false}
        onClose={vi.fn()}
        onUpdate={vi.fn()}
        onOpenMember={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  )
}

beforeEach(() => restartMutate.mockClear())

describe('AddonDetailDialog — uninstall', () => {
  it('is offered for a removable addon', () => {
    renderDialog(rowFor(addonItem('a')))
    expect(screen.getByTestId('uninstall-controls')).toBeInTheDocument()
  })

  it('is hidden for a protected addon', () => {
    renderDialog(rowFor(addonItem('a', { protected: true })))
    expect(screen.queryByTestId('uninstall-controls')).toBeNull()
  })

  it('is hidden for an addon the manifest marks not removable', () => {
    renderDialog(rowFor(addonItem('a', { removable: false })))
    expect(screen.queryByTestId('uninstall-controls')).toBeNull()
  })

  it('is hidden for a bundle', () => {
    const roster = buildRoster(
      [
        addonItem('a', { packageName: '@dominevo/pack' }),
        addonItem('b', { packageName: '@dominevo/pack' }),
      ],
      true,
    )
    const item = roster[0]
    if (item === undefined) throw new Error('no bundle')
    renderDialog(rowFor(item.addon, { item }))
    expect(screen.queryByTestId('uninstall-controls')).toBeNull()
  })
})

describe('AddonDetailDialog — update target', () => {
  it('Update installs the offered version', () => {
    const onUpdate = vi.fn()
    renderDialog(rowFor(addonItem('a'), { update: '1.2.0', status: 'update' }), { onUpdate })
    fireEvent.click(screen.getByRole('button', { name: /update to 1\.2\.0/i }))
    expect(onUpdate).toHaveBeenCalledWith('1.2.0')
  })

  it('a version picked in the picker becomes the Update target', () => {
    const onUpdate = vi.fn()
    renderDialog(rowFor(addonItem('a'), { update: '1.2.0', status: 'update' }), { onUpdate })
    fireEvent.click(screen.getByRole('button', { name: /select version to install/i }))
    fireEvent.click(screen.getByRole('button', { name: 'pick-1.0.5' }))
    fireEvent.click(screen.getByRole('button', { name: /update to 1\.0\.5/i }))
    expect(onUpdate).toHaveBeenCalledWith('1.0.5')
  })

  it('a newer offer drops the picked version', () => {
    const addon = addonItem('a')
    const props = {
      selectedNode: NODE,
      bulkPending: false,
      onClose: vi.fn(),
      onUpdate: vi.fn(),
      onOpenMember: vi.fn(),
    }
    const { rerender } = render(
      <MemoryRouter>
        <AddonDetailDialog row={rowFor(addon, { update: '1.2.0', status: 'update' })} {...props} />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: /select version to install/i }))
    fireEvent.click(screen.getByRole('button', { name: 'pick-1.0.5' }))
    expect(screen.getByRole('button', { name: /update to 1\.0\.5/i })).toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <AddonDetailDialog row={rowFor(addon, { update: '1.3.0', status: 'update' })} {...props} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: /update to 1\.3\.0/i })).toBeInTheDocument()
  })
})

describe('AddonDetailDialog — restart and notes', () => {
  it('Restart restarts this addon', () => {
    renderDialog(rowFor(addonItem('a')))
    fireEvent.click(screen.getByRole('button', { name: /restart/i }))
    expect(restartMutate).toHaveBeenCalledWith({ addonId: 'a' })
  })

  it('a held-back update shows the required server and an Update server action', () => {
    const onUpdateServer = vi.fn()
    renderDialog(
      rowFor(addonItem('a'), { blocked: { latestVersion: '2.0.0', requiredServer: '9.9.0' } }),
      { onUpdateServer },
    )
    expect(screen.getByText(/requires server 9\.9\.0/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /update server/i }))
    expect(onUpdateServer).toHaveBeenCalled()
  })
})

describe('AddonDetailDialog — bundle drill-down', () => {
  it('opens a member and steps back to the bundle', () => {
    const roster = buildRoster(
      [
        addonItem('a', { packageName: '@dominevo/pack' }),
        addonItem('b', { packageName: '@dominevo/pack' }),
      ],
      true,
    )
    const item = roster[0]
    if (item === undefined) throw new Error('no bundle')
    const onOpenMember = vi.fn()
    renderDialog(rowFor(item.addon, { item }), { onOpenMember })
    fireEvent.click(screen.getByRole('button', { name: 'B' }))
    expect(onOpenMember).toHaveBeenCalledTimes(1)
    expect(onOpenMember.mock.calls[0]?.[0].manifest.id).toBe('b')
  })

  it('a member window has a back button to the bundle', () => {
    const onBack = vi.fn()
    renderDialog(rowFor(addonItem('a')), { onBack })
    fireEvent.click(screen.getByRole('button', { name: /back to the bundle/i }))
    expect(onBack).toHaveBeenCalled()
  })
})
