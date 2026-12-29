// @vitest-environment jsdom
/** A lock and an alarm never act on one press, and never on the press that opened their question. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { alarmFixtures } from '../__fixtures__/alarm'
import { lockFixtures } from '../__fixtures__/lock'
import { REQUEST_SETTLE_MS } from '../parts/confirm-request'
import { AlarmCard } from '../scenes/alarm/AlarmCard'
import { LockCard } from '../scenes/lock/LockCard'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const wait = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}
const settle = (): void => wait(REQUEST_SETTLE_MS + 1)

function modelOf<T extends { readonly id: string }>(list: readonly T[], id: string): T {
  const found = list.find((one) => one.id === id)
  if (found === undefined) throw new Error(`no fixture ${id}`)
  return found
}

const lockActions = () => ({ onLock: vi.fn(), onUnlock: vi.fn(), onOpen: vi.fn() })
const unlocked = {
  ...modelOf(lockFixtures(), 'lock-locked').model,
  activity: 'unlocked',
  doorOpen: false,
} as const
const disarmed = { ...modelOf(alarmFixtures(), 'alarm-disarmed').model, codeRequired: false }

/** One press of a finger, or of a mouse. */
const tap = (testId: string): void => {
  const button = screen.getByTestId(testId)
  fireEvent.pointerDown(button)
  fireEvent.click(button, { detail: 1 })
}
/** One press of Enter: the click comes with the key going down. */
const enter = (button: HTMLElement, repeat = false): void => {
  fireEvent.keyDown(button, { key: 'Enter', repeat })
  fireEvent.click(button)
}

describe('a lock and an alarm, on every page', () => {
  it('locks on the second press only', () => {
    const actions = lockActions()
    render(<LockCard model={unlocked} actions={actions} />)
    tap('dc-lock-lock')
    expect(actions.onLock).not.toHaveBeenCalled()
    expect(screen.getByTestId('dc-armed-cancel')).toBeTruthy()
    settle()
    tap('dc-lock-lock')
    expect(actions.onLock).toHaveBeenCalledTimes(1)
  })

  it('still refuses to lock an open door', () => {
    render(<LockCard model={{ ...unlocked, doorOpen: true }} actions={lockActions()} />)
    expect(screen.getByTestId('dc-lock-lock').hasAttribute('disabled')).toBe(true)
  })

  it('arms an alarm without a code once that is confirmed, and not when it is called off', () => {
    const actions = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(<AlarmCard model={disarmed} actions={actions} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    expect(actions.onArm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-alarm-cancel'))
    expect(actions.onArm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    settle()
    tap('dc-alarm-confirm')
    expect(actions.onArm).toHaveBeenCalledWith('away', null)
  })

  it('takes nothing while its last command runs', () => {
    render(<LockCard model={{ ...unlocked, busy: true }} actions={lockActions()} />)
    expect(screen.getByTestId('dc-lock-lock').hasAttribute('disabled')).toBe(true)
    cleanup()
    render(
      <AlarmCard
        model={{ ...disarmed, busy: true }}
        actions={{ onArm: vi.fn(), onDisarm: vi.fn() }}
      />,
    )
    expect(screen.getByRole('radio', { name: 'Away' }).hasAttribute('disabled')).toBe(true)
  })
})

describe('the press that opened a question never answers it', () => {
  it('not as a double tap', () => {
    const actions = lockActions()
    render(<LockCard model={unlocked} actions={actions} />)
    tap('dc-lock-lock')
    wait(150)
    tap('dc-lock-lock')
    expect(actions.onLock).not.toHaveBeenCalled()
    // The question stays: a press that began after it settled answers it.
    settle()
    tap('dc-lock-lock')
    expect(actions.onLock).toHaveBeenCalledTimes(1)
  })

  it('not as Enter twice', () => {
    const actions = lockActions()
    render(<LockCard model={unlocked} actions={actions} />)
    const button = screen.getByTestId('dc-lock-lock')
    enter(button)
    wait(120)
    enter(button)
    expect(actions.onLock).not.toHaveBeenCalled()
    settle()
    enter(button)
    expect(actions.onLock).toHaveBeenCalledTimes(1)
  })

  it('not on an alarm, where the answer is another button', () => {
    const actions = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(<AlarmCard model={disarmed} actions={actions} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    wait(150)
    tap('dc-alarm-confirm')
    expect(actions.onArm).not.toHaveBeenCalled()
  })

  it('not as Enter held down', () => {
    const actions = lockActions()
    render(<LockCard model={unlocked} actions={actions} />)
    const button = screen.getByTestId('dc-lock-lock')
    enter(button)
    for (let repeat = 0; repeat < 30; repeat += 1) {
      wait(50)
      enter(button, true)
    }
    expect(actions.onLock).not.toHaveBeenCalled()
    // Released, and pressed again.
    enter(button)
    expect(actions.onLock).toHaveBeenCalledTimes(1)
  })
})

it('Space held down answers when it is let go: its click comes then, and once', () => {
  const actions = lockActions()
  render(<LockCard model={unlocked} actions={actions} />)
  tap('dc-lock-lock')
  settle()
  const button = screen.getByTestId('dc-lock-lock')
  fireEvent.keyDown(button, { key: ' ' })
  fireEvent.keyDown(button, { key: ' ', repeat: true })
  fireEvent.keyDown(button, { key: ' ', repeat: true })
  expect(actions.onLock).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(actions.onLock).toHaveBeenCalledTimes(1)
})

it('Space held down since before the question does not answer it', () => {
  const actions = lockActions()
  render(<LockCard model={unlocked} actions={actions} />)
  tap('dc-lock-lock')
  settle()
  const button = screen.getByTestId('dc-lock-lock')
  // Pressed on something else: only its repeats were seen here.
  fireEvent.keyDown(button, { key: ' ', repeat: true })
  fireEvent.click(button)
  expect(actions.onLock).not.toHaveBeenCalled()
})
