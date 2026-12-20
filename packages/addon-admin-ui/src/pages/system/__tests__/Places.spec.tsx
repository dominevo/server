// @vitest-environment jsdom
/**
 * The Places page: the list, the map edit that saves through one `places.upsert`, and the
 * confirmed delete. The map itself is stubbed (Leaflet needs layout); its contract is the
 * `onChange` it is given.
 */
import type { Place } from '@dominevo/types'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const upsertMutate = vi.fn()
const removeMutateAsync = vi.fn()
let places: readonly Place[] | undefined = []

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    usePlacesList: () => ({
      data: places,
      isPending: places === undefined,
      isError: false,
      error: null,
    }),
    useMapProviderGetMapConfig: () => ({
      data: {
        tileUrlTemplate: '/addon/map-provider/tiles/{z}/{x}/{y}',
        attribution: 'Example',
        maxZoom: 19,
        tileSizePx: 256,
      },
    }),
    useGeocoderGetStatus: () => ({ data: { enabled: false, host: null } }),
    usePlacesUpsert: () => ({ mutate: upsertMutate, isPending: false, error: null }),
    usePlacesRemove: () => ({ mutateAsync: removeMutateAsync, isPending: false }),
    GeoPointPicker: (props: {
      locate?: boolean
      onChange?: (v: { latitude: number; longitude: number; radiusM: number | null }) => void
    }) => (
      <button
        type="button"
        data-locate={String(props.locate === true)}
        onClick={() => props.onChange?.({ latitude: 45.1, longitude: 9.2, radiusM: 150 })}
      >
        pick-on-map
      </button>
    ),
    GeoAddress: (props: { latitude: number | null; longitude: number | null }) => (
      <span data-testid="address-probe">
        {props.latitude === null
          ? 'no-point'
          : `${String(props.latitude)},${String(props.longitude)}`}
      </span>
    ),
  }
})

import { PlacesPage } from '../Places'

const OFFICE: Place = { id: 'p1', name: 'Office', latitude: 45.46, longitude: 9.19, radiusM: 200 }

function renderPage(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConfirmDialogProvider>
          <PlacesPage />
        </ConfirmDialogProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
  }
  places = [OFFICE]
  upsertMutate.mockReset()
  removeMutateAsync.mockReset().mockResolvedValue({ removed: true })
})
afterEach(cleanup)

describe('PlacesPage', () => {
  it('lists the places with their radius', () => {
    renderPage()
    expect(screen.getByText('Office')).toBeTruthy()
    expect(screen.getByText(/200 m/)).toBeTruthy()
  })

  it('says there are no places only once the list answered', () => {
    places = undefined
    renderPage()
    expect(screen.queryByText(/no places yet/i)).toBeNull()
    cleanup()
    places = []
    renderPage()
    expect(screen.getByText(/no places yet/i)).toBeTruthy()
  })

  it('creates a place from a name and a point on the map with one upsert', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /add place/i }))
    const dialog = screen.getByTestId('place-dialog')
    const save = within(dialog).getByRole('button', { name: /^save$/i })
    expect(save.hasAttribute('disabled')).toBe(true)
    fireEvent.change(within(dialog).getByRole('textbox', { name: /name/i }), {
      target: { value: ' Gym ' },
    })
    expect(save.hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(dialog).getByText('pick-on-map'))
    fireEvent.click(save)
    expect(upsertMutate).toHaveBeenCalledTimes(1)
    expect(upsertMutate).toHaveBeenCalledWith({
      name: 'Gym',
      latitude: 45.1,
      longitude: 9.2,
      radiusM: 150,
    })
  })

  it('edits a place by id and writes nothing before Save', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /^edit$/i }))
    const dialog = screen.getByTestId('place-dialog')
    fireEvent.click(within(dialog).getByText('pick-on-map'))
    expect(upsertMutate).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: /^save$/i }))
    expect(upsertMutate).toHaveBeenCalledWith({
      id: 'p1',
      name: 'Office',
      latitude: 45.1,
      longitude: 9.2,
      radiusM: 150,
    })
  })

  it('offers the browser position only while creating a place', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /add place/i }))
    const create = screen.getByTestId('place-dialog')
    expect(within(create).getByText('pick-on-map').getAttribute('data-locate')).toBe('true')
    cleanup()
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /^edit$/i }))
    const edit = screen.getByTestId('place-dialog')
    expect(within(edit).getByText('pick-on-map').getAttribute('data-locate')).toBe('false')
  })

  it('shows the address of the place being edited, and of the point just picked', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /^edit$/i }))
    const dialog = screen.getByTestId('place-dialog')
    expect(within(dialog).getByTestId('address-probe').textContent).toBe('45.46,9.19')
    fireEvent.click(within(dialog).getByText('pick-on-map'))
    expect(within(dialog).getByTestId('address-probe').textContent).toBe('45.1,9.2')
  })

  it('deletes only after the confirmation', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    expect(removeMutateAsync).not.toHaveBeenCalled()
    const confirmDialog = await screen.findByText(/delete office\?/i)
    const box = confirmDialog.closest('dialog')
    expect(box).not.toBeNull()
    if (box === null) return
    fireEvent.click(within(box).getByRole('button', { name: /^delete$/i }))
    await waitFor(() => expect(removeMutateAsync).toHaveBeenCalledWith({ id: 'p1' }))
  })
})
