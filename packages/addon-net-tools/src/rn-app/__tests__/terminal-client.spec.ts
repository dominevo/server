import { describe, expect, it } from 'vitest'
import {
  createTerminalClient,
  terminalEndpoint,
  terminalRefusalButton,
  terminalRefusalKey,
  type TerminalSocket,
  type TerminalState,
} from '../terminal-client.js'
import { EN, IT } from '../i18n/index.js'

class FakeSocket implements TerminalSocket {
  binaryType = 'blob'
  onopen: (() => void) | null = null
  onmessage: ((event: { readonly data: unknown }) => void) | null = null
  onclose: ((event: { readonly code: number }) => void) | null = null
  onerror: (() => void) | null = null
  readonly sent: (string | Uint8Array)[] = []
  closedWith: number | null = null
  send(data: string | Uint8Array): void {
    this.sent.push(data)
  }
  close(code?: number): void {
    this.closedWith = code ?? 1005
  }
}

function start(): {
  socket: FakeSocket
  out: Uint8Array[]
  states: TerminalState[]
  client: ReturnType<typeof createTerminalClient>
} {
  const socket = new FakeSocket()
  const out: Uint8Array[] = []
  const states: TerminalState[] = []
  const client = createTerminalClient(socket, {
    onOutput: (bytes) => out.push(bytes),
    onState: (s) => states.push(s),
  })
  return { socket, out, states, client }
}

describe('the terminal frame protocol client', () => {
  it('asks for array buffers, so output arrives as bytes', () => {
    expect(start().socket.binaryType).toBe('arraybuffer')
  })

  it('sends keystrokes as a binary frame once open, and drops them before', () => {
    const { socket, client } = start()
    client.send(Uint8Array.of(0x03))
    expect(socket.sent).toEqual([])
    socket.onopen?.()
    client.send(Uint8Array.of(0x03))
    expect(socket.sent).toEqual([Uint8Array.of(0x03)])
  })

  it('hands a binary frame to the screen as bytes', () => {
    const { socket, out } = start()
    socket.onopen?.()
    socket.onmessage?.({ data: Uint8Array.of(104, 105).buffer })
    expect(Array.from(out[0] ?? [])).toEqual([104, 105])
  })

  it('sends a resize as the JSON text frame, and the size asked before open once it opens', () => {
    const { socket, client } = start()
    client.resize(100, 30)
    expect(socket.sent).toEqual([])
    socket.onopen?.()
    expect(socket.sent).toEqual([JSON.stringify({ type: 'resize', cols: 100, rows: 30 })])
    client.resize(120, 40)
    expect(socket.sent[1]).toBe(JSON.stringify({ type: 'resize', cols: 120, rows: 40 }))
  })

  it('an exit frame ends the session with its code, and the close after it adds nothing', () => {
    const { socket, states } = start()
    socket.onopen?.()
    socket.onmessage?.({ data: JSON.stringify({ type: 'exit', code: 130 }) })
    socket.onclose?.({ code: 1000 })
    expect(states.at(-1)).toEqual({ kind: 'exited', code: 130, signal: null })
  })

  it('an error frame is the hub refusing, with its reason, and stays the last word', () => {
    const { socket, states } = start()
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'error',
        reason: 'too-many-terminals-for-user',
      }),
    })
    socket.onclose?.({ code: 1008 })
    expect(states.at(-1)).toEqual({
      kind: 'refused',
      reason: 'too-many-terminals-for-user',
      detail: null,
    })
  })

  it('a close with no frame is "could not connect" before open and "closed" after', () => {
    const before = start()
    before.socket.onclose?.({ code: 1006 })
    expect(before.states.at(-1)).toEqual({ kind: 'closed', opened: false })
    const after = start()
    after.socket.onopen?.()
    after.socket.onclose?.({ code: 1006 })
    expect(after.states.at(-1)).toEqual({ kind: 'closed', opened: true })
  })

  it('ignores a text frame that is not a known control', () => {
    const { socket, states } = start()
    socket.onopen?.()
    socket.onmessage?.({ data: '{"type":"nope"}' })
    socket.onmessage?.({ data: 'not json' })
    expect(states.at(-1)).toEqual({ kind: 'open' })
  })

  it('closing ends the socket normally and silences it', () => {
    const { socket, states, client } = start()
    client.close()
    expect(socket.closedWith).toBe(1000)
    expect(socket.onclose).toBeNull()
    expect(states).toEqual([])
  })
})

describe('where the terminal socket goes', () => {
  const base = {
    hubUrl: (path: string) => `https://hub.example.com${path}`,
    headers: () => ({ authorization: 'Bearer t0k' }),
    hostId: 'h 1',
    cols: 80,
    rows: 24,
  }
  it('native: wss to the hub path with the size, and the bearer header', () => {
    expect(terminalEndpoint({ ...base, web: false, pageOrigin: null })).toEqual({
      kind: 'ready',
      url: 'wss://hub.example.com/addon/net-tools/terminal/?hostId=h%201&cols=80&rows=24',
      headers: { authorization: 'Bearer t0k' },
    })
  })
  it('web, same hub: no header (the session cookie goes by itself)', () => {
    const endpoint = terminalEndpoint({
      ...base,
      web: true,
      pageOrigin: 'https://hub.example.com',
    })
    expect(endpoint).toMatchObject({ kind: 'ready', headers: undefined })
  })
  it('web, a different origin: refused by name, no socket is built', () => {
    expect(
      terminalEndpoint({
        ...base,
        web: true,
        pageOrigin: 'https://other.example.com',
      }),
    ).toEqual({ kind: 'cross-origin' })
  })
  it('keeps a plain-http hub as ws', () => {
    const endpoint = terminalEndpoint({
      ...base,
      hubUrl: (path) => `http://192.0.2.5:4443${path}`,
      web: false,
      pageOrigin: null,
    })
    expect(endpoint).toMatchObject({
      url: expect.stringMatching(/^ws:\/\/192\.0\.2\.5:4443\//),
    })
  })
})

describe('naming a refusal', () => {
  it('the per-user cap and the hub total have their own words, in both languages', () => {
    for (const reason of ['too-many-terminals-for-user', 'too-many-terminals']) {
      const key = terminalRefusalKey(reason)
      expect(key).not.toBe('net.refusal.other')
      expect(EN.strings[key]).toBeDefined()
      expect(IT.strings[key]).toBeDefined()
    }
    expect(terminalRefusalKey('too-many-terminals-for-user')).not.toBe(
      terminalRefusalKey('too-many-terminals'),
    )
  })
  it('a file refusal the shell shares (host key unknown) reuses its sentence', () => {
    expect(EN.strings[terminalRefusalKey('host-key-unknown')]).toMatch(/fingerprint/i)
  })
})

describe('the one action a refused terminal offers', () => {
  it('Confirm or Check fingerprint for a host-key refusal, Fix sign-in for a sign-in one, none otherwise', () => {
    expect(terminalRefusalButton('host-key-unknown')).toMatchObject({
      labelKey: 'net.action.confirmFingerprint',
      fixes: 'fingerprint',
    })
    expect(terminalRefusalButton('host-key-changed')?.labelKey).toBe('net.action.checkFingerprint')
    expect(terminalRefusalButton('sign-in-failed')).toMatchObject({ fixes: 'sign-in' })
    expect(terminalRefusalButton('no-sign-in')?.labelKey).toBe('net.action.fixSignIn')
    expect(terminalRefusalButton('node-offline')).toBeNull()
    expect(terminalRefusalButton('shell-error')).toBeNull()
  })
})
