import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { encodeHostMessage, parseDocMessage, toBase64 } from '../terminal-bridge.js'
import { buildTerminalDocument, TERMINAL_DOC_SCRIPT } from '../terminal-document.js'

describe('the terminal document', () => {
  const html = buildTerminalDocument({
    xtermJs: 'var XTERM_MARK = "</script>";',
    xtermCss: '.xterm{}',
    fitJs: 'var FIT_MARK = 1;',
  })
  it('inlines the libraries and loads nothing from the network', () => {
    expect(html).toContain('XTERM_MARK')
    expect(html).toContain('FIT_MARK')
    expect(html).toContain('.xterm{}')
    expect(html).not.toMatch(/<script[^>]*\ssrc=/i)
    expect(html).not.toMatch(/<link\b/i)
    expect(html).not.toMatch(/https?:\/\//)
  })
  it('does not let a library close its own script tag', () => {
    expect(html.match(/<\/script>/g)).toHaveLength(3)
  })
})

/** Runs the page script against a fake xterm and a fake host, as the WebView would. */
function runPage(): {
  posted: unknown[]
  written: number[][]
  host: (message: unknown) => void
  typed: (text: string) => void
  resized: (cols: number, rows: number) => void
  fontSize: () => number
  touch: (type: string, touches: { clientX: number; clientY: number }[]) => void
} {
  const posted: unknown[] = []
  const written: number[][] = []
  let onData: (d: string) => void = () => undefined
  let onResize: (size: { cols: number; rows: number }) => void = () => undefined
  let current: FakeTerminal | null = null
  const touchListeners: Record<string, (e: { touches: unknown[] }) => void> = {}
  const listeners: ((e: { data: unknown; source: unknown }) => void)[] = []
  class FakeTerminal {
    cols = 90
    rows = 30
    constructor(public readonly options: { fontSize: number }) {
      current = this
    }
    loadAddon(): void {}
    open(): void {}
    onData(f: (d: string) => void): void {
      onData = f
    }
    onResize(f: (size: { cols: number; rows: number }) => void): void {
      onResize = f
    }
    write(bytes: Uint8Array): void {
      written.push(Array.from(bytes))
    }
    reset(): void {}
    focus(): void {}
  }
  const parent = {
    postMessage: (text: string) => posted.push(JSON.parse(text)),
  }
  const window = {
    parent,
    addEventListener: (_: string, f: (e: { data: unknown; source: unknown }) => void) =>
      listeners.push(f),
  }
  runInNewContext(TERMINAL_DOC_SCRIPT, {
    window,
    document: {
      body: { style: {} },
      getElementById: () => ({}),
      addEventListener: (type: string, f: (e: { touches: unknown[] }) => void) => {
        touchListeners[type] = f
      },
    },
    Terminal: FakeTerminal,
    FitAddon: {
      FitAddon: class {
        // A real fit recomputes the grid from the cell size, so a new font size changes it.
        fit(): void {
          if (current === null) return
          onResize({
            cols: Math.floor(900 / current.options.fontSize),
            rows: 30,
          })
        }
      },
    },
    atob: (text: string) => Buffer.from(text, 'base64').toString('binary'),
    JSON,
    Uint8Array,
  })
  return {
    posted,
    written,
    host: (message) =>
      listeners.forEach((f) => f({ data: JSON.stringify(message), source: parent })),
    typed: (text) => onData(text),
    resized: (cols, rows) => onResize({ cols, rows }),
    fontSize: () => current?.options.fontSize ?? 0,
    touch: (type, touches) => touchListeners[type]?.({ touches }),
  }
}

describe('the page script', () => {
  const theme = {
    background: 'b',
    foreground: 'f',
    cursor: 'c',
    selection: 's',
  }
  it('says hello, then reports its size once it is initialised', () => {
    const page = runPage()
    expect(page.posted).toEqual([{ t: 'hello' }])
    page.host({ t: 'init', theme, fontSize: 14, fontMin: 9, fontMax: 20 })
    expect(page.posted.at(-1)).toEqual({ t: 'ready', cols: 90, rows: 30 })
  })
  it('writes the bytes of an out message, and reports typing and resizing', () => {
    const page = runPage()
    page.host({ t: 'init', theme, fontSize: 14, fontMin: 9, fontMax: 20 })
    page.host({ t: 'out', b64: toBase64(Uint8Array.of(104, 105, 0, 255)) })
    expect(page.written).toEqual([[104, 105, 0, 255]])
    page.typed('ls\r')
    page.resized(100, 40)
    expect(page.posted.slice(-2)).toEqual([
      { t: 'data', d: 'ls\r' },
      { t: 'resize', cols: 100, rows: 40 },
    ])
  })
  it('a font message changes the size and the new grid is reported so the shell reflows', () => {
    const page = runPage()
    page.host({ t: 'init', theme, fontSize: 14, fontMin: 9, fontMax: 20 })
    page.host({ t: 'font', size: 10 })
    expect(page.fontSize()).toBe(10)
    expect(page.posted.at(-1)).toEqual({ t: 'resize', cols: 90, rows: 30 })
  })
  it('clamps a font message to the bounds and ignores one that is not a number', () => {
    const page = runPage()
    page.host({ t: 'init', theme, fontSize: 14, fontMin: 9, fontMax: 20 })
    page.host({ t: 'font', size: 400 })
    expect(page.fontSize()).toBe(20)
    page.host({ t: 'font', size: 'x' })
    expect(page.fontSize()).toBe(20)
    page.host({ t: 'font', size: 1 })
    expect(page.fontSize()).toBe(9)
  })
  it('a pinch scales the text inside the bounds and reports the size when the fingers lift', () => {
    const page = runPage()
    page.host({ t: 'init', theme, fontSize: 10, fontMin: 9, fontMax: 20 })
    const at = (gap: number): { clientX: number; clientY: number }[] => [
      { clientX: 0, clientY: 0 },
      { clientX: gap, clientY: 0 },
    ]
    page.touch('touchstart', at(100))
    page.touch('touchmove', at(150))
    expect(page.fontSize()).toBe(15)
    page.touch('touchmove', at(1000))
    expect(page.fontSize()).toBe(20)
    page.touch('touchend', [])
    expect(page.posted.at(-1)).toEqual({ t: 'font', size: 20 })
  })
  it('ignores output before it is initialised', () => {
    const page = runPage()
    page.host({ t: 'out', b64: toBase64(Uint8Array.of(1)) })
    expect(page.written).toEqual([])
  })
})

describe('the bridge messages', () => {
  it('base64 matches the standard encoding at every padding length', () => {
    for (const bytes of [[], [1], [1, 2], [1, 2, 3], [250, 251, 252, 253]]) {
      expect(toBase64(Uint8Array.from(bytes))).toBe(Buffer.from(bytes).toString('base64'))
    }
  })
  it('a page message is validated; anything else is dropped', () => {
    expect(parseDocMessage('{"t":"data","d":"x"}')).toEqual({
      t: 'data',
      d: 'x',
    })
    expect(parseDocMessage('{"t":"resize","cols":0,"rows":5}')).toBeNull()
    expect(parseDocMessage('{"t":"font","size":12}')).toEqual({
      t: 'font',
      size: 12,
    })
    expect(parseDocMessage('{"t":"font","size":400}')).toBeNull()
    expect(parseDocMessage('{"t":"font","size":3}')).toBeNull()
    expect(parseDocMessage('{"t":"eval","code":"x"}')).toBeNull()
    expect(parseDocMessage('nope')).toBeNull()
    expect(parseDocMessage(42)).toBeNull()
  })
  it('an app message is plain JSON', () => {
    expect(JSON.parse(encodeHostMessage({ t: 'clear' }))).toEqual({
      t: 'clear',
    })
  })
})
