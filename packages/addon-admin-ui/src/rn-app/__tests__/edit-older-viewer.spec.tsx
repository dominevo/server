/** On a viewer without the grid of host API 40 the app stays as it was: it shows, and arranges nothing. */
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lampOff } from '../../dashboards/__fixtures__/tiles'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

// What the app takes from the kit, as an older viewer gives it: everything but the grid.
vi.mock('../kit-parts', async (original) => ({
  ...(await original<typeof import('../kit-parts')>()),
  KitEditGrid: undefined,
}))

beforeEach(() => resetHost())
afterEach(cleanup)

it('loads, shows the dashboard of its owner and offers no arranging', async () => {
  const { hostApi } = await import('../index')
  const { open } = await import('./command-screen')
  servePage([lampOff(1, 'Sofa')])
  open()
  expect(await screen.findByRole('button', { name: /^Sofa/ }, { timeout: 3_000 })).toBeTruthy()
  expect(screen.queryByTestId('edit-dashboard')).toBeNull()
  expect(hostApi).toBe(37)
  expect(host.attempts).toEqual([])
})
