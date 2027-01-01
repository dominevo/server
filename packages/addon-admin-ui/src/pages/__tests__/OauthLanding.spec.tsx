// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { OAUTH_RETURN_DELAY_MS } from '../../lib/oauth-landing'
import { OauthLandingPage } from '../OauthLanding'

const BROKER_OK = { status: 'success', addonId: 'google-services', brokerId: 'google_001' } as const

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('OauthLandingPage', () => {
  it('a finished sign-in says so and returns to the broker page on its own', () => {
    const onContinue = vi.fn()
    render(<OauthLandingPage outcome={BROKER_OK} closable={false} onContinue={onContinue} />)
    expect(screen.getByTestId('oauth-landing-title').textContent).toBe('Signed in')
    expect(onContinue).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(OAUTH_RETURN_DELAY_MS)
    })
    expect(onContinue).toHaveBeenCalledWith(
      '/integrations?tab=services&integration=google-services&section=brokers',
    )
  })

  it('the button returns right away', () => {
    const onContinue = vi.fn()
    render(<OauthLandingPage outcome={BROKER_OK} closable={false} onContinue={onContinue} />)
    fireEvent.click(screen.getByRole('button', { name: 'Back to Dominevo' }))
    expect(onContinue).toHaveBeenCalledTimes(1)
  })

  it('a sign-out reads as one', () => {
    render(
      <OauthLandingPage
        outcome={{ ...BROKER_OK, action: 'disconnect' }}
        closable={false}
        onContinue={vi.fn()}
      />,
    )
    expect(screen.getByTestId('oauth-landing-title').textContent).toBe('Signed out')
  })

  it('a terminal sign-in says to go back to the terminal and returns to the sessions list', () => {
    const onContinue = vi.fn()
    render(
      <OauthLandingPage
        outcome={{ status: 'success', action: 'cli-login' }}
        closable={false}
        onContinue={onContinue}
      />,
    )
    expect(screen.getByTestId('oauth-landing-title').textContent).toBe('Terminal signed in')
    act(() => {
      vi.advanceTimersByTime(OAUTH_RETURN_DELAY_MS)
    })
    expect(onContinue).toHaveBeenCalledWith('/system/access?tab=access')
  })

  it('a failure names the reason in words and does NOT return on its own', () => {
    const onContinue = vi.fn()
    render(
      <OauthLandingPage
        outcome={{ status: 'error', addonId: 'google-services', reason: 'access_denied' }}
        closable={false}
        onContinue={onContinue}
      />,
    )
    expect(screen.getByTestId('oauth-landing-title').textContent).toBe('Sign-in did not finish')
    expect(screen.getByTestId('oauth-landing-reason').textContent).toMatch(/denied/i)
    act(() => {
      vi.advanceTimersByTime(OAUTH_RETURN_DELAY_MS * 3)
    })
    expect(onContinue).not.toHaveBeenCalled()
  })

  it('every reason code has its own wording, and an unknown one a generic line', () => {
    const texts = new Set<string>()
    for (const reason of [
      'access_denied',
      'invalid_state',
      'invalid_request',
      'unknown_broker',
      'not_configured',
      'exchange_failed',
      'no_authorization_code',
      'no_refresh_token',
      'unavailable',
      'unknown',
    ] as const) {
      const { unmount } = render(
        <OauthLandingPage
          outcome={{ status: 'error', reason }}
          closable={false}
          onContinue={vi.fn()}
        />,
      )
      texts.add(screen.getByTestId('oauth-landing-reason').textContent ?? '')
      unmount()
    }
    expect(texts.size).toBe(10)
  })

  it('offers to close only a window that was opened as a popup', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <OauthLandingPage
        outcome={BROKER_OK}
        closable={false}
        onContinue={vi.fn()}
        onClose={onClose}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Close this window' })).toBeNull()
    rerender(
      <OauthLandingPage outcome={BROKER_OK} closable onContinue={vi.fn()} onClose={onClose} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close this window' }))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('OauthLandingPage: a landing that asks for a confirmation', () => {
  const CONFIRM = { status: 'confirm', addonId: 'media-library', integration: 'youtube' } as const
  const flush = async (): Promise<void> => {
    await act(async () => {
      await Promise.resolve()
    })
  }
  const clientOf = (
    view: { person: string; account: string | null } | null,
    answered: { status: 'success' } | { status: 'error'; reason: 'access_denied' } = {
      status: 'success',
    },
  ) => ({
    view: vi.fn(async () => view),
    answer: vi.fn(async (_accept: boolean) => answered),
  })

  it('shows whose account the sign-in would be linked to, links nothing by itself and never leaves on its own', async () => {
    const onContinue = vi.fn()
    const client = clientOf({ person: 'Ann Example', account: 'Ann on YouTube' })
    render(
      <OauthLandingPage
        outcome={CONFIRM}
        closable={false}
        onContinue={onContinue}
        confirm={client}
      />,
    )
    expect(screen.getByTestId('oauth-confirm-loading')).toBeTruthy()
    await flush()
    expect(screen.getByTestId('oauth-landing-title').textContent).toBe('Link this account?')
    expect(screen.getByTestId('oauth-confirm-person').textContent).toBe('Ann Example')
    expect(screen.getByTestId('oauth-confirm-account').textContent).toBe(
      'Signed in as: Ann on YouTube',
    )
    expect(client.view).toHaveBeenCalledTimes(1)
    expect(client.answer).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(OAUTH_RETURN_DELAY_MS * 10)
    })
    expect(client.answer).not.toHaveBeenCalled()
    expect(onContinue).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Back to Dominevo' })).toBeNull()
  })

  it('shows both names as text, whatever they contain', async () => {
    const client = clientOf({ person: '<img src=x onerror=alert(1)>', account: '<b>x</b>' })
    const { container } = render(
      <OauthLandingPage outcome={CONFIRM} closable={false} onContinue={vi.fn()} confirm={client} />,
    )
    await flush()
    expect(screen.getByTestId('oauth-confirm-person').textContent).toBe(
      '<img src=x onerror=alert(1)>',
    )
    expect(container.querySelector('img[src="x"]')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
  })

  it('links only on the confirmation, once', async () => {
    const client = clientOf({ person: 'Ann Example', account: null })
    render(
      <OauthLandingPage outcome={CONFIRM} closable={false} onContinue={vi.fn()} confirm={client} />,
    )
    await flush()
    expect(screen.queryByTestId('oauth-confirm-account')).toBeNull()
    const accept = screen.getByRole('button', { name: 'Link to this account' })
    fireEvent.click(accept)
    fireEvent.click(accept)
    await flush()
    expect(client.answer.mock.calls).toEqual([[true]])
    expect(screen.getByTestId('oauth-landing-title').textContent).toBe('Account linked')
  })

  it('sends a refusal and says nothing was connected', async () => {
    const client = clientOf(
      { person: 'Ann Example', account: null },
      { status: 'error', reason: 'access_denied' },
    )
    render(
      <OauthLandingPage outcome={CONFIRM} closable={false} onContinue={vi.fn()} confirm={client} />,
    )
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Do not link' }))
    await flush()
    expect(client.answer.mock.calls).toEqual([[false]])
    expect(screen.getByTestId('oauth-landing-reason').textContent).toBe(
      'Access was denied, so nothing was connected.',
    )
  })

  it('offers nothing to confirm when the hub has nothing waiting', async () => {
    const client = clientOf(null)
    render(
      <OauthLandingPage outcome={CONFIRM} closable={false} onContinue={vi.fn()} confirm={client} />,
    )
    await flush()
    expect(screen.queryByRole('button', { name: 'Link to this account' })).toBeNull()
    expect(screen.getByTestId('oauth-landing-reason').textContent).toContain('expired')
    expect(client.answer).not.toHaveBeenCalled()
  })
})
