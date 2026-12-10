// @vitest-environment jsdom
/**
 * "Back up now" optional extras: absent folders are not offered, ticking one
 * adds its size to the extras total and puts its id in `dataFolders`; with no
 * optional folder nothing is rendered and the payload carries no `dataFolders`.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mutate = vi.fn()
let optionalFolders: unknown[] | undefined
let addonList: unknown[] | undefined
let triggerError: { message: string } | null = null

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useBackupListAvailableDatabases: () => ({
      data: { answered: true, databases: ['settings', 'events'] },
    }),
    useBackupListLocations: () => ({
      data: [
        {
          name: 'addons-data',
          sizeBytes: 100,
          fileCount: 1,
          present: true,
          optionalFolders,
        },
      ],
    }),
    useAddonsList: () => ({ data: addonList }),
    useBackupTrigger: () => ({ mutate, isPending: false, error: triggerError }),
  }
})

import { BackupNowDialog } from '../BackupNowDialog'

const clips = {
  id: 'addons-data/rec/clips',
  addonId: 'rec',
  label: 'Recorded clips',
  sizeBytes: 3 * 1024 * 1024,
  fileCount: 3,
  present: true,
}
const cache = {
  ...clips,
  id: 'addons-data/models/cache',
  addonId: 'models',
  label: 'Model cache',
  sizeBytes: 1024 * 1024,
}
const gone = {
  ...clips,
  id: 'addons-data/rec/tmp',
  label: 'Scratch',
  present: false,
}

function open(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BackupNowDialog onClose={() => undefined} />
    </QueryClientProvider>,
  )
}

function listRow(value: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-value="${value}"]`)
  if (el === null) throw new Error(`no row ${value}`)
  return el
}

describe('BackupNowDialog optional extras', () => {
  beforeEach(() => {
    mutate.mockReset()
    triggerError = null
    addonList = [{ manifest: { id: 'rec', name: 'Recorder' } }]
    optionalFolders = [clips, cache, gone]
  })
  afterEach(cleanup)

  it('lists present folders unchecked and skips a folder that is not present', () => {
    open()
    expect(screen.getByText('Recorded clips')).toBeTruthy()
    expect(screen.getByText('Model cache')).toBeTruthy()
    expect(screen.queryByText('Scratch')).toBeNull()
    expect(listRow('addons-data/rec/clips').getAttribute('aria-selected')).toBe('false')
  })

  it('shows the addon display name and falls back to the id', () => {
    open()
    expect(screen.getByText('Recorder')).toBeTruthy()
    expect(screen.queryByText('rec')).toBeNull()
    expect(screen.getByText('models')).toBeTruthy()
  })

  it('shows the addon id while the name query has not answered', () => {
    addonList = undefined
    open()
    expect(screen.getByText('rec')).toBeTruthy()
  })

  it('sends the ticked ids as dataFolders and totals their sizes', async () => {
    open()
    expect(screen.queryByTestId('backup-now-extras-total')).toBeNull()
    fireEvent.click(listRow('addons-data/rec/clips'))
    fireEvent.click(listRow('addons-data/models/cache'))
    expect(screen.getByTestId('backup-now-extras-total').textContent).toContain('4.0 MB')
    await act(async () => {
      fireEvent.click(screen.getByTestId('backup-now-run'))
    })
    expect(mutate).toHaveBeenCalledWith({
      databases: ['settings'],
      dataFolders: ['addons-data/rec/clips', 'addons-data/models/cache'],
    })
  })

  it('omits dataFolders when nothing is ticked', async () => {
    open()
    await act(async () => {
      fireEvent.click(screen.getByTestId('backup-now-run'))
    })
    expect(mutate).toHaveBeenCalledWith({ databases: ['settings'] })
  })

  it('renders nothing without optional folders', () => {
    optionalFolders = undefined
    open()
    expect(screen.queryByTestId('backup-now-extras')).toBeNull()
    expect(screen.queryByText('Optional extras')).toBeNull()
  })

  it('shows a refusal through the existing error line', () => {
    triggerError = { message: 'Unknown data folder: addons-data/x/y' }
    open()
    expect(screen.getByRole('alert').textContent).toContain('Unknown data folder')
  })
})
