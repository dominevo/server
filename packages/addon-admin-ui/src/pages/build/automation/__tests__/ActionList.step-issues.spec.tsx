/** A refused save that names a step is shown inside that step's card, and only there. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useMissingDeviceIds: () => [],
}))
vi.mock('../../flow/CommandStep', () => ({ CommandStep: () => null }))

import { ActionList } from '../ActionList'

function mount(stepIssues?: ReadonlyMap<number, string>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ActionList
        actions={[
          { kind: 'wait', seconds: 1 },
          { kind: 'wait', seconds: 2 },
        ]}
        devices={[]}
        onChange={() => undefined}
        {...(stepIssues === undefined ? {} : { stepIssues })}
      />
    </QueryClientProvider>,
  )
}

describe('ActionList stepIssues', () => {
  it('shows the reason on the step it names and on no other', () => {
    mount(new Map([[1, 'device 7 no longer exists: remove it or replace it']]))
    expect(screen.getByTestId('step-issue-1').textContent).toContain('device 7 no longer exists')
    expect(screen.queryByTestId('step-issue-0')).toBeNull()
  })

  it('shows nothing without an issue', () => {
    mount()
    expect(screen.queryByTestId('step-issue-0')).toBeNull()
    expect(screen.queryByTestId('step-issue-1')).toBeNull()
  })
})
