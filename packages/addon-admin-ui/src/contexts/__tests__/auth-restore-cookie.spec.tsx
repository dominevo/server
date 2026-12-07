/**
 * A restored session is not reported signed in until its httpOnly session
 * cookie POST has completed: a cookie-only page may be loaded right after the
 * first bridge `ready`, which the protected layout posts once the user is set.
 */
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function jwt(exp: number): string {
  const b64 = (v: object): string => btoa(JSON.stringify(v)).replace(/=+$/, '')
  return `${b64({ alg: 'none' })}.${b64({ sub: 'u1', username: 'admin', isAdmin: true, exp, scopes: [] })}.sig`
}

const FRESH = jwt(Math.floor(Date.now() / 1000) + 7200)

class FakeSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = 0
  private listeners = new Map<string, Array<(ev: unknown) => void>>()
  constructor(readonly url: string) {
    setTimeout(() => {
      this.readyState = 1
      this.emit('open', {})
    }, 0)
  }
  send(raw: string): void {
    if (raw === 'PONG' || raw === 'PING') return
    const msg: unknown = JSON.parse(raw)
    if (typeof msg !== 'object' || msg === null) return
    if (Reflect.get(msg, 'method') === 'connectionParams') return
    const id: unknown = Reflect.get(msg, 'id')
    setTimeout(() => {
      this.emit('message', {
        data: JSON.stringify({ id, result: { type: 'data', data: { json: {} } } }),
      })
    }, 0)
  }
  close(): void {
    this.readyState = 3
  }
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  removeEventListener(): void {}
  private emit(type: string, ev: unknown): void {
    for (const fn of this.listeners.get(type) ?? []) fn(ev)
  }
}

vi.mock('../../lib/connection-health', () => ({ reportSdkConnectionState: vi.fn() }))

import { AuthProvider, useAuth } from '../auth-context'

function WhoAmI() {
  const { user, loading } = useAuth()
  return <div data-testid="who">{loading ? 'loading' : (user?.username ?? 'anonymous')}</div>
}

let releaseCookie: () => void = () => {}
let cookiePosts = 0

beforeEach(() => {
  cookiePosts = 0
  localStorage.clear()
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      if (String(input).includes('/api/auth/session')) {
        cookiePosts += 1
        await new Promise<void>((resolve) => {
          releaseCookie = resolve
        })
      }
      return new Response('{}', { status: 200 })
    }),
  )
})

afterEach(async () => {
  const { resetSystem } = await import('../../lib/backend')
  const { sessionKeeper } = await import('../../lib/admin-session')
  sessionKeeper().stop()
  resetSystem()
  vi.unstubAllGlobals()
})

describe('restoreSession and the session cookie', () => {
  it('does not reach the signed-in state before the cookie POST resolves', async () => {
    localStorage.setItem('dominevo_admin_token', FRESH)
    render(
      <AuthProvider>
        <WhoAmI />
      </AuthProvider>,
    )
    await waitFor(() => expect(cookiePosts).toBe(1))
    // Let system.info resolve over the fake socket; the cookie POST is still pending.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(screen.getByTestId('who').textContent).toBe('loading')
    releaseCookie()
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('admin'))
  })
})
