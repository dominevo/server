// @vitest-environment jsdom
/**
 * A host (the embed page) asks a card to open a confirmation it already has. The request
 * only arms the prompt; nothing runs until the user confirms, and one request opens one
 * prompt, once.
 */
import type { TileConfirm } from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ReactElement, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { alarmFixtures } from '../__fixtures__/alarm'
import { coverFixtures } from '../__fixtures__/cover'
import { lockFixtures } from '../__fixtures__/lock'
import { sirenFixtures } from '../__fixtures__/siren'
import { AlarmCard } from '../scenes/alarm/AlarmCard'
import { CoverCard } from '../scenes/cover/CoverCard'
import { LockCard } from '../scenes/lock/LockCard'
import { SirenCard } from '../scenes/siren/SirenCard'
import { ArmedButton } from '../parts/ArmedButton'
import {
  type DeviceConfirmRequest,
  DeviceConfirmRequestProvider,
  REQUEST_SETTLE_MS,
} from '../parts/confirm-request'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Let a host-opened prompt settle: a confirming press must start after this. */
const settle = (): void => {
  act(() => {
    vi.advanceTimersByTime(REQUEST_SETTLE_MS + 1)
  })
}

const request = (id: number, word: TileConfirm): DeviceConfirmRequest => ({ id, word })

function fixture<T extends { readonly id: string }>(list: readonly T[], id: string): T {
  const found = list.find((f) => f.id === id)
  if (found === undefined) throw new Error(`no fixture ${id}`)
  return found
}

const armed = (testId: string): string | null =>
  screen.getByTestId(testId).closest('[data-armed]')?.getAttribute('data-armed') ?? null

function Button({ word, disabled }: { word: TileConfirm; disabled?: boolean }): ReactElement {
  return (
    <ArmedButton confirmWord={word} disabled={disabled} onConfirm={run} testId="b">
      Go
    </ArmedButton>
  )
}
const run = vi.fn()

describe('a host request on an armed button', () => {
  afterEach(() => run.mockReset())

  it('opens the prompt for its word and runs nothing until the user confirms, then once', () => {
    render(
      <DeviceConfirmRequestProvider request={request(1, 'siren')}>
        <Button word="siren" />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('b')).toBe('true')
    expect(run).not.toHaveBeenCalled()
    settle()
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
    expect(armed('b')).toBe('false')
  })

  it('leaves a button of another word alone', () => {
    render(
      <DeviceConfirmRequestProvider request={request(1, 'unlock')}>
        <Button word="siren" />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('b')).toBe('false')
  })

  it('does not arm a disabled button', () => {
    render(
      <DeviceConfirmRequestProvider request={request(1, 'siren')}>
        <Button word="siren" disabled />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('b')).toBe('false')
  })

  it('holds a request that arrived before the button existed, and opens it once', () => {
    function Late(): ReactElement {
      const [ready, setReady] = useState(false)
      return (
        <DeviceConfirmRequestProvider request={request(1, 'siren')}>
          <button type="button" data-testid="load" onClick={() => setReady(true)} />
          {ready ? <Button word="siren" /> : null}
        </DeviceConfirmRequestProvider>
      )
    }
    render(<Late />)
    fireEvent.click(screen.getByTestId('load'))
    expect(armed('b')).toBe('true')
    // Cancel, then the same request is not served again by a re-render.
    fireEvent.click(screen.getByTestId('dc-armed-cancel'))
    expect(armed('b')).toBe('false')
    fireEvent.click(screen.getByTestId('load'))
    expect(armed('b')).toBe('false')
  })

  it('opens again for a second message, not for a repeat of the first', () => {
    const view = render(
      <DeviceConfirmRequestProvider request={request(1, 'siren')}>
        <Button word="siren" />
      </DeviceConfirmRequestProvider>,
    )
    fireEvent.click(screen.getByTestId('dc-armed-cancel'))
    view.rerender(
      <DeviceConfirmRequestProvider request={request(1, 'siren')}>
        <Button word="siren" />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('b')).toBe('false')
    view.rerender(
      <DeviceConfirmRequestProvider request={request(2, 'siren')}>
        <Button word="siren" />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('b')).toBe('true')
  })

  it('closes the prompt by its own window, as for a tap', () => {
    render(
      <DeviceConfirmRequestProvider request={request(1, 'siren')}>
        <Button word="siren" />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('b')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(5_001)
    })
    expect(armed('b')).toBe('false')
    expect(run).not.toHaveBeenCalled()
  })
})

describe('a host request on the cards', () => {
  const noop = (): void => undefined
  const lockActions = { onLock: vi.fn(), onUnlock: vi.fn(), onOpen: vi.fn() }

  it('unlock arms the lock card’s Unlock and never the door latch', () => {
    render(
      <DeviceConfirmRequestProvider request={request(1, 'unlock')}>
        <LockCard model={fixture(lockFixtures(), 'lock-locked').model} actions={lockActions} />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('dc-lock-unlock')).toBe('true')
    expect(armed('dc-lock-open')).toBe('false')
    expect(lockActions.onUnlock).not.toHaveBeenCalled()
    settle()
    fireEvent.click(screen.getByTestId('dc-lock-unlock'))
    expect(lockActions.onUnlock).toHaveBeenCalledTimes(1)
  })

  it('siren arms the siren’s Sound', () => {
    const onTrigger = vi.fn()
    render(
      <DeviceConfirmRequestProvider request={request(1, 'siren')}>
        <SirenCard
          model={fixture(sirenFixtures(), 'siren-silent').model}
          actions={{
            onTrigger,
            onStop: noop,
            onTimerStart: () => Promise.resolve({ ok: true as const, activeUntil: 0 }),
            onTimerSave: () => Promise.resolve(),
            onTimerStop: () => Promise.resolve(),
          }}
        />
      </DeviceConfirmRequestProvider>,
    )
    expect(armed('dc-siren-sound')).toBe('true')
    expect(onTrigger).not.toHaveBeenCalled()
  })

  it('disarm opens the disarm confirmation of an armed panel, and runs nothing', () => {
    const actions = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(
      <DeviceConfirmRequestProvider request={request(1, 'disarm')}>
        <AlarmCard model={fixture(alarmFixtures(), 'alarm-away').model} actions={actions} />
      </DeviceConfirmRequestProvider>,
    )
    expect(screen.getByTestId('dc-alarm-confirm')).toBeTruthy()
    expect(actions.onDisarm).not.toHaveBeenCalled()
    settle()
    fireEvent.click(screen.getByTestId('dc-alarm-confirm'))
    expect(actions.onDisarm).toHaveBeenCalledTimes(1)
  })

  it('disarm does nothing on a panel that is already disarmed', () => {
    render(
      <DeviceConfirmRequestProvider request={request(1, 'disarm')}>
        <AlarmCard
          model={fixture(alarmFixtures(), 'alarm-disarmed').model}
          actions={{ onArm: noop, onDisarm: noop }}
        />
      </DeviceConfirmRequestProvider>,
    )
    expect(screen.queryByTestId('dc-alarm-confirm')).toBeNull()
  })

  it('garage-open and garage-close arm only the direction the garage can move', () => {
    const model = fixture(coverFixtures(), 'cover-garage').model
    const opened: TileConfirm[] = []
    for (const word of ['garage-open', 'garage-close'] as const) {
      const actions = {
        onOpen: vi.fn(),
        onClose: vi.fn(),
        onStop: noop,
        onPosition: noop,
        onTilt: noop,
      }
      render(
        <DeviceConfirmRequestProvider request={request(1, word)}>
          <CoverCard model={model} actions={actions} />
        </DeviceConfirmRequestProvider>,
      )
      if (armed('dc-cover-main') === 'true') opened.push(word)
      expect(actions.onOpen).not.toHaveBeenCalled()
      expect(actions.onClose).not.toHaveBeenCalled()
      cleanup()
    }
    expect(opened).toHaveLength(1)
  })

  it('opens no garage word on a door', () => {
    const door = fixture(coverFixtures(), 'cover-door').model
    for (const word of ['garage-open', 'garage-close'] as const) {
      render(
        <DeviceConfirmRequestProvider request={request(1, word)}>
          <CoverCard
            model={door}
            actions={{ onOpen: noop, onClose: noop, onStop: noop, onPosition: noop, onTilt: noop }}
          />
        </DeviceConfirmRequestProvider>,
      )
      expect(armed('dc-cover-main')).toBe('false')
      cleanup()
    }
  })

  it('opens a garage word on a gate', () => {
    const gate = fixture(coverFixtures(), 'cover-gate').model
    const opened = ['garage-open', 'garage-close'].filter((word) => {
      render(
        <DeviceConfirmRequestProvider request={request(1, word as TileConfirm)}>
          <CoverCard
            model={gate}
            actions={{ onOpen: noop, onClose: noop, onStop: noop, onPosition: noop, onTilt: noop }}
          />
        </DeviceConfirmRequestProvider>,
      )
      const on = armed('dc-cover-main') === 'true'
      cleanup()
      return on
    })
    expect(opened).toHaveLength(1)
  })
})

describe('a tap already under the finger when the host opens the prompt', () => {
  const noop = (): void => undefined
  const wrap = (req: DeviceConfirmRequest | null): ReactElement => (
    <DeviceConfirmRequestProvider request={req}>
      <Button word="siren" />
    </DeviceConfirmRequestProvider>
  )
  afterEach(() => run.mockReset())

  it('does not confirm: the press began before the prompt opened', () => {
    const view = render(wrap(null))
    fireEvent.pointerDown(screen.getByTestId('b'))
    view.rerender(wrap(request(1, 'siren')))
    expect(armed('b')).toBe('true')
    settle()
    fireEvent.click(screen.getByTestId('b'))
    expect(run).not.toHaveBeenCalled()
    expect(armed('b')).toBe('true')
  })

  it('does not confirm a click that lands as the prompt appears', () => {
    render(wrap(request(1, 'siren')))
    fireEvent.click(screen.getByTestId('b'))
    expect(run).not.toHaveBeenCalled()
    expect(armed('b')).toBe('true')
  })

  it('does not confirm a press that starts inside the settle time', () => {
    render(wrap(request(1, 'siren')))
    fireEvent.pointerDown(screen.getByTestId('b'))
    settle()
    fireEvent.click(screen.getByTestId('b'))
    expect(run).not.toHaveBeenCalled()
  })

  it('confirms a real later tap, once', () => {
    render(wrap(request(1, 'siren')))
    settle()
    fireEvent.pointerDown(screen.getByTestId('b'))
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('confirms a keyboard or assistive click after the settle time', () => {
    render(wrap(request(1, 'siren')))
    settle()
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('leaves a prompt the user armed by a tap exactly as it was', () => {
    render(wrap(null))
    fireEvent.pointerDown(screen.getByTestId('b'))
    fireEvent.click(screen.getByTestId('b'))
    fireEvent.pointerDown(screen.getByTestId('b'))
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('protects the alarm confirmation the same way', () => {
    const actions = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(
      <DeviceConfirmRequestProvider request={request(1, 'disarm')}>
        <AlarmCard model={fixture(alarmFixtures(), 'alarm-away').model} actions={actions} />
      </DeviceConfirmRequestProvider>,
    )
    fireEvent.click(screen.getByTestId('dc-alarm-confirm'))
    expect(actions.onDisarm).not.toHaveBeenCalled()
    settle()
    fireEvent.click(screen.getByTestId('dc-alarm-confirm'))
    expect(actions.onDisarm).toHaveBeenCalledTimes(1)
    expect(noop).toBeDefined()
  })

  const key = (testId: string, init: { key: string; repeat?: boolean }): void => {
    fireEvent.keyDown(screen.getByTestId(testId), init)
  }

  it('does not confirm from a key held since before the prompt, even once repeats arrive', () => {
    render(wrap(request(1, 'siren')))
    settle()
    // The held key's first keydown happened elsewhere: only its repeats are seen here.
    key('b', { key: 'Enter', repeat: true })
    fireEvent.click(screen.getByTestId('b'))
    expect(run).not.toHaveBeenCalled()
    // Released and pressed again: a new press confirms, once.
    key('b', { key: 'Enter' })
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('confirms a single Enter after the settle once, and a Space whose click comes on keyup', () => {
    render(wrap(request(1, 'siren')))
    settle()
    key('b', { key: 'Enter' })
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
    cleanup()
    run.mockReset()
    render(wrap(request(2, 'siren')))
    settle()
    key('b', { key: ' ' })
    fireEvent.keyUp(screen.getByTestId('b'), { key: ' ' })
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('refuses a pointer click whose press began elsewhere, and keeps no press for it', () => {
    render(wrap(request(1, 'siren')))
    settle()
    fireEvent.click(screen.getByTestId('b'), { detail: 1 })
    expect(run).not.toHaveBeenCalled()
  })

  it('measures the settle on a monotonic clock, not the wall clock', () => {
    render(wrap(request(1, 'siren')))
    vi.setSystemTime(Date.now() + 3_600_000)
    fireEvent.click(screen.getByTestId('b'))
    expect(run).not.toHaveBeenCalled()
  })

  it('a host request after the user armed the prompt neither restarts the settle nor drops the tap', () => {
    const view = render(wrap(null))
    fireEvent.pointerDown(screen.getByTestId('b'))
    fireEvent.click(screen.getByTestId('b'))
    expect(armed('b')).toBe('true')
    view.rerender(wrap(request(1, 'siren')))
    fireEvent.pointerDown(screen.getByTestId('b'))
    fireEvent.click(screen.getByTestId('b'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('protects the alarm confirmation from a held key and a stray pointer click', () => {
    const actions = { onArm: vi.fn(), onDisarm: vi.fn() }
    render(
      <DeviceConfirmRequestProvider request={request(1, 'disarm')}>
        <AlarmCard model={fixture(alarmFixtures(), 'alarm-away').model} actions={actions} />
      </DeviceConfirmRequestProvider>,
    )
    settle()
    const confirm = screen.getByTestId('dc-alarm-confirm')
    fireEvent.keyDown(confirm, { key: 'Enter', repeat: true })
    fireEvent.click(confirm)
    fireEvent.click(confirm, { detail: 1 })
    expect(actions.onDisarm).not.toHaveBeenCalled()
    fireEvent.keyDown(confirm, { key: 'Enter' })
    fireEvent.click(confirm)
    expect(actions.onDisarm).toHaveBeenCalledTimes(1)
  })
})
