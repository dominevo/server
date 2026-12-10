import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface User {
  id: string
  username: string
  displayName: string | null
}
let users: readonly User[] | undefined
interface ListOptions {
  enabled: boolean
  staleTime?: number
  retry?: boolean
}
const listUsers = vi.fn((_input: undefined, _options: ListOptions) => ({ data: users }))

vi.mock('../../../generated/system-hooks', () => ({
  useUserManagementListUsers: (input: undefined, options: ListOptions) => listUsers(input, options),
}))

import { DeviceOwnerTag, deviceOwnerLabel } from '../DeviceOwnerTag'

beforeEach(() => {
  users = [
    { id: 'u1', username: 'gianluca', displayName: null },
    { id: 'u2', username: 'anna', displayName: ' Anna R. ' },
  ]
  listUsers.mockClear()
})
afterEach(cleanup)

describe('DeviceOwnerTag', () => {
  it('names the owning account from the owner relation', () => {
    render(<DeviceOwnerTag ownerUserId="u1" />)
    expect(screen.getByTestId('device-owner-tag').textContent).toBe('gianluca')
  })

  it('prefers the display name, trimmed', () => {
    render(<DeviceOwnerTag ownerUserId="u2" />)
    expect(screen.getByTestId('device-owner-tag').textContent).toBe('Anna R.')
    expect(deviceOwnerLabel({ id: 'x', username: 'bob', displayName: '  ' })).toBe('bob')
  })

  it.each([undefined, null, ''])('draws nothing and reads no users for owner %j', (owner) => {
    render(<DeviceOwnerTag ownerUserId={owner} />)
    expect(screen.queryByTestId('device-owner-tag')).toBeNull()
    expect(listUsers.mock.calls.every(([, options]) => options.enabled === false)).toBe(true)
  })

  it('reads the user list from a shared five-minute cache and never retries a refusal', () => {
    render(<DeviceOwnerTag ownerUserId="u1" />)
    const options = listUsers.mock.calls[0]?.[1]
    expect(options?.staleTime).toBe(5 * 60_000)
    expect(options?.retry).toBe(false)
  })

  it('draws nothing while the user list has not answered or is refused', () => {
    users = undefined
    render(<DeviceOwnerTag ownerUserId="u1" />)
    expect(screen.queryByTestId('device-owner-tag')).toBeNull()
  })

  it('draws nothing for an owner the list does not name, never a raw id', () => {
    render(<DeviceOwnerTag ownerUserId="gone" />)
    expect(screen.queryByTestId('device-owner-tag')).toBeNull()
    expect(screen.queryByText('gone')).toBeNull()
  })
})
