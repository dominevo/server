import { DASHBOARD_BOUNDS, type DashboardContent } from '@dominevo/types/client'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { HOME } from '../../__fixtures__/documents'
import { SaveProblem } from '../SaveProblem'

afterEach(cleanup)

it('a dashboard over the limit says how large it is, not the sentence of the hub', () => {
  // Two bytes each: the limit is in bytes, not in characters.
  const content: DashboardContent = { ...HOME, title: 'è'.repeat(DASHBOARD_BOUNDS.bytes / 2) }
  render(
    <SaveProblem
      problem={{ status: 'refused', code: 'invalid', message: 'the dashboard is 262800 bytes' }}
      content={content}
      tiles={{ tileOf: () => ({ status: 'pending' }) }}
      onReload={() => undefined}
      onKeepMine={() => undefined}
    />,
  )
  expect(screen.getByText(/too large: 257 KB, and at most 256 KB fit/)).toBeTruthy()
  expect(screen.queryByText(/262800/)).toBeNull()
})
