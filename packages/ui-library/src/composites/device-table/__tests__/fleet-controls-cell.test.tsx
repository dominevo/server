// @vitest-environment jsdom
/**
 * The controls cell of the fleet table (planning#1567): one maximum width for
 * every device type. On a phone the row folds its control, so the row's sheet
 * must carry the whole of it: the row's own control first, then the other actions.
 */
import { fireEvent, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeAll, expect, it, vi } from 'vitest'
import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { CONTROLS_CELL_MAX_CLASS, SHEET_WHOLE_CONTROL_CLASS } from '../fleet-columns'

vi.mock('../../../generated/system-hooks', () => ({
  useDeviceManagerListAll: () => ({ data: undefined, isError: false }),
  useAddonsList: () => ({ data: [] }),
  useUserManagementListUsers: () => ({ data: undefined }),
  useHeroLayoutGetRowModels: () => ({
    status: 'pending',
    data: undefined,
    refetch: async () => undefined,
  }),
}))
vi.mock('../../device-item/actions', () => ({
  DeviceItemActions: ({ part }: { readonly part?: string }) => <b data-part={part ?? 'all'} />,
}))

import { DeviceFleetTable } from '../device-fleet-table'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (media: string) => ({
      matches: true,
      media,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

const partsIn = (root: Element | null): readonly (string | null)[] =>
  [...(root?.querySelectorAll('[data-part]') ?? [])].map((el) => el.getAttribute('data-part'))

const TYPES: readonly string[] = [
  'light',
  'fan',
  'climate',
  'media-player',
  'vacuum',
  'cover',
  'lock',
  'sensor',
]

function renderFleet(types: readonly string[]) {
  const trpc = {
    deviceManager: { getBindings: { query: async () => ({ deviceId: 0, entries: [] }) } },
  } as unknown as UseDeviceProxyTrpc // documented test-fake boundary
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmDialogProvider>
        <DeviceFleetTable
          trpc={trpc}
          devices={types.map((type, i) => ({
            id: i + 1,
            stableId: `s-${String(i + 1)}`,
            addonId: 'test',
            type,
            name: `Row ${type}`,
            online: true,
            disabled: false,
            parentDeviceId: null,
            role: null,
          }))}
        />
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
}

it('every row, whatever its type, has the same bounded controls cell', () => {
  const { container } = renderFleet(TYPES)
  const cells = [...container.querySelectorAll('[data-controls-cell]')]
  expect(cells).toHaveLength(TYPES.length)
  for (const cell of cells) {
    for (const cls of CONTROLS_CELL_MAX_CLASS.split(' ')) {
      expect(cell.classList.contains(cls)).toBe(true)
    }
  }
})

it('the sheet of a phone row leads with the whole control the row folds', () => {
  const { container } = renderFleet(['fan'])
  const cell = container.querySelector('[data-controls-cell]')
  expect(partsIn(cell)).toEqual(['main'])
  const row = cell?.closest('tr')
  if (row === null || row === undefined) throw new Error('no row')
  fireEvent.click(row)
  const sheet = document.querySelector('[data-data-table-sheet]')
  expect(partsIn(sheet)).toEqual(['main', 'lead', 'rest'])
  const whole = sheet?.querySelector('[data-part="main"]')?.parentElement
  for (const cls of SHEET_WHOLE_CONTROL_CLASS.split(' ')) {
    expect(whole?.classList.contains(cls)).toBe(true)
  }
})
