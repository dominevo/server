import type { DeviceDisplayOverride } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { PageSaveProvider } from '../../settings/page-save'
import { QuickDetailSaveProvider, useQuickDetailSave } from '../quick-detail-save'

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(async () => undefined), isPending: false }

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useSystem: () => ({ trpcClient: {} }),
    useDeviceManagerSetRole: () => mutation,
    useDeviceManagerSetDisplay: () => mutation,
    useDeviceManagerSetName: () => mutation,
    useDeviceManagerSetTags: () => mutation,
    useDeviceManagerListAreas: () => ({ data: [] }),
    useDeviceManagerSetDeviceArea: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerEnsureArea: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeviceManagerSetLocation: () => mutation,
  }
})

function NameEditor(): ReactNode {
  const save = useQuickDetailSave()
  return (
    <button type="button" onClick={() => save?.setIdentityName('Renamed')}>
      rename
    </button>
  )
}

interface Seed {
  readonly name: string
  readonly areaId: string
  readonly role: string | null
  readonly display: DeviceDisplayOverride | undefined
}

const PRISTINE: Seed = { name: 'Pet feeder', areaId: '', role: null, display: undefined }

function renderWith(seed: Seed, hosted = false): void {
  const tree = (
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <QuickDetailSaveProvider deviceId={5063} seed={seed}>
            <NameEditor />
          </QuickDetailSaveProvider>
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>
  )
  render(hosted ? <PageSaveProvider>{tree}</PageSaveProvider> : tree)
}

describe('the Save / Discard footer', () => {
  it('is absent while nothing has changed', () => {
    renderWith(PRISTINE)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull()
  })

  it('stays absent for an empty display override', () => {
    renderWith({ ...PRISTINE, display: {} })
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('appears with the first edit and leaves when the edit is discarded', () => {
    renderWith(PRISTINE)
    fireEvent.click(screen.getByRole('button', { name: 'rename' }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('on its own (the quick-detail modal) draws its footer and saves the name itself', async () => {
    mutation.mutateAsync.mockClear()
    renderWith(PRISTINE)
    fireEvent.click(screen.getByRole('button', { name: 'rename' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mutation.mutateAsync).toHaveBeenCalledWith({ deviceId: 5063, name: 'Renamed' }),
    )
  })

  it('inside a page save bar (Customize) draws no footer: the page bar saves the name', async () => {
    mutation.mutateAsync.mockClear()
    renderWith(PRISTINE, true)
    fireEvent.click(screen.getByRole('button', { name: 'rename' }))
    // Exactly one Save and one Discard: the page's, not a second footer.
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Discard' })).toHaveLength(1)
    expect(mutation.mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mutation.mutateAsync).toHaveBeenCalledWith({ deviceId: 5063, name: 'Renamed' }),
    )
  })
})
