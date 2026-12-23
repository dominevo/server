// @vitest-environment jsdom
/** The access gate on screen: only a real denial refuses, and a failed read offers Retry that asks the hub again. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CalendarGate } from '../CalendarGate.js'

const kit = vi.hoisted(() => ({ state: 'pending', retry: vi.fn() }))
vi.mock('react-native', () => ({ View: (props: { children?: ReactNode }) => createElement('div', null, props.children), StyleSheet: { create: (styles: unknown) => styles }, Platform: { OS: 'web' } }))
vi.mock('@dominevo/viewer-kit', () => ({
  useKitTheme: () => ({ colors: { background: '#000' } }),
  EmptyState: (props: { title: string }) => createElement('p', { 'data-testid': 'denied' }, props.title),
}))
vi.mock('../use-calendar-text.js', () => ({ useCalendarText: () => (key: string) => key }))
vi.mock('../kit-parts.js', () => ({
  useKitFeature: () => kit.state,
  useKitFeatureRetry: () => kit.retry,
  ErrorState: (props: { onRetry?: () => void }) => createElement('button', { 'data-testid': 'retry', onClick: props.onRetry }, 'error'),
}))

function show(state: string) {
  kit.state = state
  return render(createElement(CalendarGate, null, createElement('span', { 'data-testid': 'app' })))
}

describe('CalendarGate', () => {
  afterEach(cleanup)
  it('shows the app when granted', () => expect(show('granted').queryByTestId('app')).not.toBeNull())
  it('pending shows neither the app nor a refusal', () => {
    const view = show('pending')
    expect(view.queryByTestId('app')).toBeNull()
    expect(view.queryByTestId('denied')).toBeNull()
    expect(view.queryByTestId('retry')).toBeNull()
  })
  it('denied says so', () => expect(show('denied').queryByTestId('denied')?.textContent).toBe('v2.access.notForYourAccount'))
  it('unavailable is an error whose Retry asks the hub again', () => {
    const view = show('unavailable')
    expect(view.queryByTestId('denied')).toBeNull()
    fireEvent.click(view.getByTestId('retry'))
    expect(kit.retry).toHaveBeenCalledTimes(1)
  })
})
