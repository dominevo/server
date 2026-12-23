// @vitest-environment jsdom
/**
 * The relay hub id line under the notification targets: an administrator reads and copies the
 * hub's anonymous id at the push relay. Nobody else is shown it, and an id that has not been
 * answered is never drawn as an empty value.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const HUB_ID = '3f0c6a52-9d1e-4b7a-8c11-5e2f7a9b0d44'

const state = vi.hoisted(() => ({
  isAdmin: true,
  mode: 'answer' as 'answer' | 'hang' | 'fail' | 'null',
  calls: 0,
}))

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'ann', isAdmin: state.isAdmin } }),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const real = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...real,
    useSystem: () => ({
      trpcClient: {
        personalDeviceApp: {
          getPushRelayInfo: {
            query: () => {
              state.calls += 1
              if (state.mode === 'hang') return new Promise(() => undefined)
              if (state.mode === 'null') return Promise.resolve(null)
              if (state.mode === 'fail') return Promise.reject(new Error('no provider'))
              return Promise.resolve({ relayBaseUrl: 'https://relay.example.com', hubId: HUB_ID })
            },
          },
        },
      },
    }),
  }
})

import { PushRelayHubId } from '../PushRelayHubId'

function renderLine() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PushRelayHubId />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  state.isAdmin = true
  state.mode = 'answer'
  state.calls = 0
})
afterEach(cleanup)

describe('PushRelayHubId', () => {
  it('shows an administrator the whole id, with a copy button that carries it', async () => {
    renderLine()
    await waitFor(() => expect(screen.getByTestId('push-relay-hub-id').textContent).toBe(HUB_ID))
    expect(screen.getByRole('button', { name: /copy/i })).toBeTruthy()
  })

  it('shows nothing to a user who is not an administrator, and does not ask for it', async () => {
    state.isAdmin = false
    const { container } = renderLine()
    await Promise.resolve()
    expect(container.textContent).toBe('')
    expect(state.calls).toBe(0)
  })

  it('draws nothing while the id has not been answered', () => {
    state.mode = 'hang'
    const { container } = renderLine()
    expect(container.textContent).toBe('')
  })

  it('draws nothing when the read fails', async () => {
    state.mode = 'fail'
    const { container } = renderLine()
    await waitFor(() => expect(state.calls).toBe(1))
    await Promise.resolve()
    expect(container.textContent).toBe('')
  })

  it('leaves the page standing, and draws nothing, when the answer carries no id', async () => {
    state.mode = 'null'
    const { container } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <span>page</span>
        <PushRelayHubId />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(state.calls).toBe(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(container.textContent).toBe('page')
  })
})
