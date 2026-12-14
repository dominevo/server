/** planning#1234: a lock trigger row filters by who operated it - and only a lock row, never beside a hold. */
import type { DeviceBecomesLeaf } from '@dominevo/types'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/ui-library', async () => {
  const real = await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...real,
    trpc: {
      useQueries: () => [
        {
          isPending: false,
          isError: false,
          data: { principals: [], complete: true },
        },
      ],
    },
  }
})

import { LockPrincipalFields, withPrincipal } from '../LockPrincipalFields'

const LOCK: DeviceBecomesLeaf = {
  kind: 'device-becomes',
  deviceId: 4,
  cap: 'lock-control',
  fieldPath: 'state',
  becomes: 'unlocked',
}

describe('LockPrincipalFields', () => {
  it('is offered on a lock-control row only', () => {
    render(<LockPrincipalFields leaf={{ ...LOCK, cap: 'switch' }} onChange={() => {}} />)
    expect(screen.queryByTestId('lock-principal-fields')).toBeNull()
  })

  it('is not offered beside a hold (the schema refuses the pair)', () => {
    render(
      <LockPrincipalFields
        leaf={{ ...LOCK, for: { ms: 5000, mode: 'held' } }}
        onChange={() => {}}
      />,
    )
    expect(screen.queryByTestId('lock-principal-fields')).toBeNull()
  })

  it('a picked method is written under principal, keeping the rest of the leaf', () => {
    const changes: DeviceBecomesLeaf[] = []
    render(<LockPrincipalFields leaf={LOCK} onChange={(next) => changes.push(next)} />)
    fireEvent.click(screen.getByTestId('lock-method-pin'))
    expect(changes).toEqual([{ ...LOCK, principal: { methods: ['pin'] } }])
  })

  it('a typed user is written under principal.users', () => {
    const changes: DeviceBecomesLeaf[] = []
    render(<LockPrincipalFields leaf={LOCK} onChange={(next) => changes.push(next)} />)
    fireEvent.change(screen.getByTestId('lock-users-custom'), {
      target: { value: 'Alice' },
    })
    fireEvent.keyDown(screen.getByTestId('lock-users-custom'), {
      key: 'Enter',
    })
    expect(changes).toEqual([{ ...LOCK, principal: { users: [{ name: 'Alice' }] } }])
  })
})

describe('withPrincipal', () => {
  it('removes the key when nothing is named, so the leaf round-trips', () => {
    const withIt: DeviceBecomesLeaf = {
      ...LOCK,
      principal: { methods: ['pin'] },
    }
    expect(withPrincipal(withIt, { users: [], methods: [] })).toEqual(LOCK)
  })
})
