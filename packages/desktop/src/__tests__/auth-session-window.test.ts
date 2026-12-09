import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeWin {
  readonly options: Record<string, unknown>
  readonly handlers: Map<string, () => void>
  destroyed: boolean
  close(): void
}
const wins: FakeWin[] = []

vi.mock('electron', () => {
  class BrowserWindow implements FakeWin {
    readonly options: Record<string, unknown>
    readonly handlers = new Map<string, () => void>()
    destroyed = false
    readonly webContents = {
      on: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    }
    constructor(options: Record<string, unknown>) {
      this.options = options
      wins.push(this)
    }
    setMenuBarVisibility(): void {}
    on(event: string, handler: () => void): void {
      this.handlers.set(event, handler)
    }
    loadURL(): Promise<void> {
      return new Promise(() => {})
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    close(): void {
      this.destroyed = true
      this.handlers.get('closed')?.()
    }
  }
  return { BrowserWindow, shell: { openExternal: vi.fn() } }
})

const START = 'https://hub.example.com/auth/start?state=abc'
const deps = { partition: 'p', parent: null, log: vi.fn() }

describe('auth session window', () => {
  beforeEach(() => {
    wins.length = 0
    vi.resetModules()
  })

  it('on darwin is a closable child window, never a modal sheet', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    try {
      const { openAuthSessionWindow } = await import('../role/auth-session-window')
      const parent = {} as never
      void openAuthSessionWindow(START, { ...deps, parent })
      expect(wins[0]?.options['modal']).toBe(false)
      expect(wins[0]?.options['parent']).toBe(parent)
    } finally {
      if (platform) Object.defineProperty(process, 'platform', platform)
    }
  })

  it('closing the window settles cancelled', async () => {
    const { openAuthSessionWindow } = await import('../role/auth-session-window')
    const result = openAuthSessionWindow(START, deps)
    wins[0]?.close()
    await expect(result).resolves.toEqual({ status: 'cancelled' })
  })

  it('cancelAuthSession closes the pending window and settles cancelled', async () => {
    const { openAuthSessionWindow, cancelAuthSession } = await import('../role/auth-session-window')
    const result = openAuthSessionWindow(START, deps)
    cancelAuthSession()
    expect(wins[0]?.destroyed).toBe(true)
    await expect(result).resolves.toEqual({ status: 'cancelled' })
  })

  it('cancelAuthSession with nothing pending is a no-op', async () => {
    const { openAuthSessionWindow, cancelAuthSession } = await import('../role/auth-session-window')
    expect(() => cancelAuthSession()).not.toThrow()
    const result = openAuthSessionWindow(START, deps)
    wins[0]?.close()
    await result
    expect(() => cancelAuthSession()).not.toThrow()
  })
})
