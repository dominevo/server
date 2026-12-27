/** What the shell says between the load of the document and the first layout is not lost. */
import { afterEach, describe, expect, it } from 'vitest'
import { listenForShellGreeting, shellGreeting } from '../app-shell-greeting'

const ENVELOPE = { dominevo: 'app-bridge', v: 1 } as const

/** As the viewer's native WebView delivers it: a script injection, with no source and no origin. */
function inject(data: unknown, origin = ''): void {
  window.dispatchEvent(new MessageEvent('message', { data, origin }))
}

let stop: () => void = () => undefined

function openInWebView(): void {
  Reflect.set(window, 'ReactNativeWebView', { postMessage: () => undefined })
  stop = listenForShellGreeting()
}

afterEach(() => {
  stop()
  Reflect.deleteProperty(window, 'ReactNativeWebView')
})

describe('the greeting of the shell', () => {
  it('is silence until the shell speaks', () => {
    openInWebView()
    expect(shellGreeting()).toEqual({ framed: false, mode: null })
  })

  it('keeps the hello and the last theme', () => {
    openInWebView()
    inject({ ...ENVELOPE, type: 'hello' })
    inject({ ...ENVELOPE, type: 'theme', mode: 'dark' })
    inject({ ...ENVELOPE, type: 'theme', mode: 'light' })
    expect(shellGreeting()).toEqual({ framed: true, mode: 'light' })
  })

  it('is not taken from a page that is not the shell', () => {
    openInWebView()
    inject({ ...ENVELOPE, type: 'hello' }, 'https://example.com')
    expect(shellGreeting().framed).toBe(false)
  })

  it('is not taken in a plain tab', () => {
    stop = listenForShellGreeting()
    inject({ ...ENVELOPE, type: 'hello' })
    expect(shellGreeting().framed).toBe(false)
  })
})
