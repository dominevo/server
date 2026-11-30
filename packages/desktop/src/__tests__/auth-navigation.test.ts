import { describe, expect, it, vi } from 'vitest'
import {
  classifyAuthNavigation,
  classifyAuthWindowOpen,
  wireAuthNavigation,
  type AuthNavigationEvent,
  type AuthNavigationTarget,
} from '../role/auth-navigation'

describe('classifyAuthNavigation', () => {
  it('catches the app callback, query and all', () => {
    expect(classifyAuthNavigation('dominevo://auth-callback?code=abc&state=s', 's')).toEqual({
      kind: 'callback',
      callbackUrl: 'dominevo://auth-callback?code=abc&state=s',
    })
    expect(classifyAuthNavigation('dominevo.dev://auth-callback?code=1&state=s', 's').kind).toBe(
      'callback',
    )
    // The empty-host form the OS layer produces.
    expect(classifyAuthNavigation('dominevo:///auth-callback?code=1&state=s', 's').kind).toBe(
      'callback',
    )
    expect(classifyAuthNavigation('dominevo://auth-callback?state=s', 's').kind).toBe('callback')
  })

  it('lets the sign-in pages themselves through', () => {
    expect(classifyAuthNavigation('https://hub.lan:4443/login?redirect=x', 's')).toEqual({
      kind: 'allow',
    })
    expect(classifyAuthNavigation('https://idp.example/authorize', 's').kind).toBe('allow')
    // A callback NAMED in a query is still just a page.
    expect(
      classifyAuthNavigation('https://hub.lan/login?redirect=dominevo://auth-callback', 's').kind,
    ).toBe('allow')
  })

  it('blocks every other scheme and look-alike callback', () => {
    for (const url of [
      'dominevo://evil',
      'dominevo://auth-callback.evil.example?code=1',
      'dominevo://auth-callback/extra?code=1',
      'dominevo-viewer://app/',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,x',
      'not a url',
      '',
    ]) {
      expect(classifyAuthNavigation(url, 's').kind, url).toBe('block')
    }
  })
})

describe("classifyAuthNavigation — the callback is tied to this window's flow", () => {
  it('stops a callback whose state is missing or belongs to another flow', () => {
    expect(classifyAuthNavigation('dominevo://auth-callback?code=1&state=other', 's').kind).toBe(
      'block',
    )
    expect(classifyAuthNavigation('dominevo://auth-callback?code=1', 's').kind).toBe('block')
  })

  it('never delivers a callback reached in a subframe', () => {
    expect(classifyAuthNavigation('dominevo://auth-callback?code=1&state=s', 's', false).kind).toBe(
      'block',
    )
  })
})

describe('classifyAuthWindowOpen', () => {
  it('sends web links to the system browser and never hands dominevo: to the OS', () => {
    expect(classifyAuthWindowOpen('https://idp.example/help')).toEqual({
      action: 'external',
      url: 'https://idp.example/help',
    })
    expect(classifyAuthWindowOpen('dominevo://auth-callback?code=1')).toEqual({ action: 'deny' })
    expect(classifyAuthWindowOpen('dominevo://anything')).toEqual({ action: 'deny' })
    expect(classifyAuthWindowOpen('javascript:1')).toEqual({ action: 'deny' })
  })
})

type Listener = (event: AuthNavigationEvent) => void

function fakeTarget(): {
  target: AuthNavigationTarget
  fire: (name: string, url: string, isMainFrame?: boolean) => AuthNavigationEvent
} {
  const listeners = new Map<string, Listener[]>()
  const target: AuthNavigationTarget = {
    on(name, listener) {
      listeners.set(name, [...(listeners.get(name) ?? []), listener])
    },
  }
  return {
    target,
    fire(name, url, isMainFrame = true) {
      const event: AuthNavigationEvent = { url, isMainFrame, preventDefault: vi.fn() }
      for (const l of listeners.get(name) ?? []) l(event)
      return event
    },
  }
}

describe('wireAuthNavigation', () => {
  it('completes on a callback reached by redirect, navigate or frame navigate, and stops that navigation', () => {
    for (const name of ['will-redirect', 'will-navigate', 'will-frame-navigate']) {
      const { target, fire } = fakeTarget()
      const onCallback = vi.fn()
      wireAuthNavigation(target, 's', { onCallback, onBlocked: vi.fn() })
      const event = fire(name, 'dominevo://auth-callback?code=9&state=s')
      expect(event.preventDefault, name).toHaveBeenCalled()
      expect(onCallback, name).toHaveBeenCalledWith('dominevo://auth-callback?code=9&state=s')
    }
  })

  it('leaves a web page navigation alone and stops an unknown scheme', () => {
    const { target, fire } = fakeTarget()
    const onCallback = vi.fn()
    const onBlocked = vi.fn()
    wireAuthNavigation(target, 's', { onCallback, onBlocked })
    const web = fire('will-redirect', 'https://hub.lan/login')
    expect(web.preventDefault).not.toHaveBeenCalled()
    const odd = fire('will-navigate', 'dominevo://evil')
    expect(odd.preventDefault).toHaveBeenCalled()
    expect(onBlocked).toHaveBeenCalledWith('dominevo://evil')
    expect(onCallback).not.toHaveBeenCalled()
  })

  it('stops a callback from a subframe and one with a foreign state, delivering neither', () => {
    const { target, fire } = fakeTarget()
    const onCallback = vi.fn()
    const onBlocked = vi.fn()
    wireAuthNavigation(target, 's', { onCallback, onBlocked })
    const frame = fire('will-frame-navigate', 'dominevo://auth-callback?code=1&state=s', false)
    const foreign = fire('will-redirect', 'dominevo://auth-callback?code=1&state=zzz')
    expect(frame.preventDefault).toHaveBeenCalled()
    expect(foreign.preventDefault).toHaveBeenCalled()
    expect(onCallback).not.toHaveBeenCalled()
    expect(onBlocked).toHaveBeenCalledTimes(2)
  })
})
