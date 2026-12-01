// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const serverToasts = vi.hoisted(() => ({
  onData: undefined as ((value: unknown) => void) | undefined,
}))

vi.mock('../../generated/system-hooks', () => ({
  useToastOnToast: (_input: unknown, opts: { onData: (value: unknown) => void }) => {
    serverToasts.onData = opts.onData
  },
}))

import { Toast } from '../toast'
import { ToastContainer } from '../../composites/toast-container'
import { pushToast } from '../../lib/toast-bus'

describe('Toast', () => {
  it('draws the severity with its token tint and dismisses on request', () => {
    const onDismiss = vi.fn()
    render(<Toast title="Saved" message="All good" severity="critical" onDismiss={onDismiss} />)
    expect(screen.getByRole('status').innerHTML).toContain('bg-danger/10')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('has no dismiss control without a handler', () => {
    render(<Toast title="t" message="m" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('ToastContainer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows a locally pushed toast and drops it after its duration', () => {
    render(<ToastContainer />)
    expect(screen.queryByText('Done')).toBeNull()
    act(() => pushToast({ title: 'Done', message: 'It worked', severity: 'info', duration: 1000 }))
    expect(screen.getByText('Done')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1100)
    })
    expect(screen.queryByText('Done')).toBeNull()
  })

  it('shows what the server subscription delivers', () => {
    render(<ToastContainer />)
    act(() => serverToasts.onData?.({ title: 'From hub', message: 'hello', severity: 'warning' }))
    expect(screen.getByText('From hub')).toBeTruthy()
  })

  it('keeps a toast with duration 0 until it is dismissed', () => {
    render(<ToastContainer />)
    act(() => pushToast({ title: 'Sticky', message: 'm', severity: 'info', duration: 0 }))
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByText('Sticky')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Sticky')).toBeNull()
  })
})
