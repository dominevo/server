// @vitest-environment jsdom
/** A host where a lock and an alarm never act on one press (`DeviceCardFrameProvider asksFirst`). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { alarmFixtures } from '../__fixtures__/alarm'
import { lockFixtures } from '../__fixtures__/lock'
import { AlarmCard } from '../scenes/alarm/AlarmCard'
import { LockCard } from '../scenes/lock/LockCard'
import { DeviceCardFrameProvider } from '../shell/DeviceCard'

afterEach(cleanup)

function modelOf<T extends { readonly id: string }>(list: readonly T[], id: string): T {
  const found = list.find((one) => one.id === id)
  if (found === undefined) throw new Error(`no fixture ${id}`)
  return found
}

const asking = (card: ReactElement): ReactElement => (
  <DeviceCardFrameProvider frame="bare" asksFirst>
    {card}
  </DeviceCardFrameProvider>
)
const lockActions = () => ({ onLock: vi.fn(), onUnlock: vi.fn(), onOpen: vi.fn() })
const unlocked = {
  ...modelOf(lockFixtures(), 'lock-locked').model,
  activity: 'unlocked',
  doorOpen: false,
} as const
const disarmed = { ...modelOf(alarmFixtures(), 'alarm-disarmed').model, codeRequired: false }

describe('a host that asks first', () => {
  it('locks on the second press only', () => {
    const actions = lockActions()
    render(asking(<LockCard model={unlocked} actions={actions} />))
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(actions.onLock).not.toHaveBeenCalled()
    expect(screen.getByTestId('dc-armed-cancel')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(actions.onLock).toHaveBeenCalledTimes(1)
  })

  it('still refuses to lock an open door', () => {
    const actions = lockActions()
    render(asking(<LockCard model={{ ...unlocked, doorOpen: true }} actions={actions} />))
    expect(screen.getByTestId('dc-lock-lock').hasAttribute('disabled')).toBe(true)
  })

  it('arms an alarm without a code once that is confirmed, and not when it is called off', () => {
    const actions = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(asking(<AlarmCard model={disarmed} actions={actions} />))
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    expect(actions.onArm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-alarm-cancel'))
    expect(actions.onArm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    fireEvent.click(screen.getByTestId('dc-alarm-confirm'))
    expect(actions.onArm).toHaveBeenCalledWith('away', null)
  })

  it('is not what every host is: elsewhere locking and arming act at once', () => {
    const lock = lockActions()
    render(<LockCard model={unlocked} actions={lock} />)
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(lock.onLock).toHaveBeenCalledTimes(1)
    cleanup()
    const alarm = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(<AlarmCard model={disarmed} actions={alarm} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    expect(alarm.onArm).toHaveBeenCalledTimes(1)
  })
})

it('a key held down on a button never answers the question it opened', () => {
  const actions = lockActions()
  render(asking(<LockCard model={unlocked} actions={actions} />))
  const button = screen.getByTestId('dc-lock-lock')
  fireEvent.keyDown(button, { key: 'Enter' })
  fireEvent.click(button)
  for (let repeat = 0; repeat < 3; repeat += 1) {
    fireEvent.keyDown(button, { key: 'Enter', repeat: true })
    fireEvent.click(button)
  }
  expect(actions.onLock).not.toHaveBeenCalled()
  // Released, and pressed again.
  fireEvent.keyDown(button, { key: 'Enter' })
  fireEvent.click(button)
  expect(actions.onLock).toHaveBeenCalledTimes(1)
})
