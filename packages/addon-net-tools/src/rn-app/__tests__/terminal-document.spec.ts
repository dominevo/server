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
} {
  const posted: unknown[] = []
  const written: number[][] = []
  let onData: (d: string) => void = () => undefined
  let onResize: (size: { cols: number; rows: number }) => void = () => undefined
  const listeners: ((e: { data: unknown; source: unknown }) => void)[] = []
  class FakeTerminal {
    cols = 90
    rows = 30
    constructor(public readonly options: unknown) {}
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
      addEventListener: () => undefined,
    },
    Terminal: FakeTerminal,
    FitAddon: {
      FitAddon: class {
        fit(): void {}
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
    page.host({ t: 'init', theme, fontSize: 14 })
    expect(page.posted.at(-1)).toEqual({ t: 'ready', cols: 90, rows: 30 })
  })
  it('writes the bytes of an out message, and reports typing and resizing', () => {
    const page = runPage()
    page.host({ t: 'init', theme, fontSize: 14 })
    page.host({ t: 'out', b64: toBase64(Uint8Array.of(104, 105, 0, 255)) })
    expect(page.written).toEqual([[104, 105, 0, 255]])
    page.typed('ls\r')
    page.resized(100, 40)
    expect(page.posted.slice(-2)).toEqual([
      { t: 'data', d: 'ls\r' },
      { t: 'resize', cols: 100, rows: 40 },
    ])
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
