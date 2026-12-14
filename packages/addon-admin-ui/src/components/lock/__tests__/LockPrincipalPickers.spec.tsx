/** The picker's three answers (planning#1234, D315): pending, answered-empty, failed - never one for another. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeQuery {
  isPending: boolean
  isError: boolean
  data: { principals: unknown[]; complete: boolean } | undefined
}
const state: { queries: FakeQuery[] } = { queries: [] }

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return { ...real, trpc: { useQueries: () => state.queries } }
})

import { LockMethodsPicker, LockUsersPicker } from '../LockPrincipalPickers'

function answered(principals: unknown[]): FakeQuery {
  return {
    isPending: false,
    isError: false,
    data: { principals, complete: true },
  }
}

describe('LockUsersPicker', () => {
  beforeEach(() => {
    state.queries = []
  })

  it('an unanswered read is a skeleton, with no empty claim', () => {
    state.queries = [{ isPending: true, isError: false, data: undefined }]
    render(<LockUsersPicker deviceIds={[1]} value={[]} onChange={() => {}} />)
    expect(screen.getByTestId('lock-users-loading')).toBeInTheDocument()
    expect(screen.queryByTestId('lock-users-empty')).toBeNull()
  })

  it('an answered empty list says no one has operated it, and free text still works', () => {
    state.queries = [answered([])]
    const changes: unknown[] = []
    render(<LockUsersPicker deviceIds={[1]} value={[]} onChange={(v) => changes.push(v)} />)
    expect(screen.getByTestId('lock-users-empty')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('lock-users-custom'), {
      target: { value: 'Carol' },
    })
    fireEvent.keyDown(screen.getByTestId('lock-users-custom'), {
      key: 'Enter',
    })
    expect(changes).toEqual([[{ name: 'Carol' }]])
  })

  it('a failed read is an error, not "no one", and free text still works', () => {
    state.queries = [{ isPending: false, isError: true, data: undefined }]
    render(<LockUsersPicker deviceIds={[1]} value={[]} onChange={() => {}} />)
    expect(screen.getByTestId('lock-users-error')).toBeInTheDocument()
    expect(screen.queryByTestId('lock-users-empty')).toBeNull()
    expect(screen.getByTestId('lock-users-custom')).toBeInTheDocument()
  })

  it('a mixed result lists the answered locks and says some could not be read', () => {
    state.queries = [
      { isPending: false, isError: true, data: undefined },
      answered([{ name: 'Alice', userRef: '1', method: 'pin', lastAt: 5 }]),
    ]
    render(<LockUsersPicker deviceIds={[1, 2]} value={[]} onChange={() => {}} />)
    expect(screen.queryByTestId('lock-users-error')).toBeNull()
    expect(screen.getByTestId('lock-users-partial-failure')).toBeInTheDocument()
  })

  it('shows the stored users as removable chips', () => {
    state.queries = [answered([{ name: 'Alice', userRef: '1', method: 'pin', lastAt: 5 }])]
    const changes: unknown[] = []
    render(
      <LockUsersPicker
        deviceIds={[1]}
        value={[{ name: 'Alice' }]}
        onChange={(v) => changes.push(v)}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Remove Alice/ }))
    expect(changes).toEqual([[]])
  })
})

describe('never an empty array', () => {
  it('removing the last user reports an empty list for the caller to omit the key', () => {
    state.queries = [answered([])]
    const changes: unknown[] = []
    render(
      <LockUsersPicker
        deviceIds={[1]}
        value={[{ name: 'Alice' }]}
        onChange={(v) => changes.push(v)}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Remove Alice/ }))
    expect(changes).toEqual([[]])
  })
})

describe('LockMethodsPicker', () => {
  it('toggles a method and reports the set in catalogue order', () => {
    const changes: unknown[] = []
    render(<LockMethodsPicker value={['face']} onChange={(v) => changes.push(v)} />)
    fireEvent.click(screen.getByTestId('lock-method-pin'))
    expect(changes).toEqual([['pin', 'face']])
    expect(screen.getByTestId('lock-method-face')).toHaveAttribute('aria-pressed', 'true')
  })
})
