import { describe, expect, it } from 'vitest'
import {
  createTerminalClient,
  createTerminalConnector,
  mintTerminalTicket,
  openableEndpoint,
  terminalEndpoint,
  terminalRefusalButton,
  terminalRefusalKey,
  type TerminalSocket,
  type TerminalState,
} from '../terminal-client.js'
import {
  initialShell,
  shellEventOf,
  stepShell,
  type ShellState,
  type ShellStep,
} from '../terminal-session.js'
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
  it('web, a different origin: needs a ticket, no socket is built yet', () => {
    expect(
      terminalEndpoint({
        ...base,
        web: true,
        pageOrigin: 'https://other.example.com',
      }),
    ).toEqual({
      kind: 'ticket',
      url: 'wss://hub.example.com/addon/net-tools/terminal/?hostId=h%201&cols=80&rows=24',
    })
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

describe('a ticket for a page off the hub origin (planning#1247)', () => {
  const ticketEndpoint = {
    kind: 'ticket',
    url: 'wss://hub.example.com/addon/net-tools/terminal/?hostId=h&cols=80&rows=24',
  } as const
  it('appends the minted ticket to the socket url, with no header', async () => {
    const opened = await openableEndpoint(ticketEndpoint, async () => 'a-b_c')
    expect(opened).toEqual({
      kind: 'ready',
      url: 'wss://hub.example.com/addon/net-tools/terminal/?hostId=h&cols=80&rows=24&ticket=a-b_c',
      headers: undefined,
    })
  })
  it('a ready endpoint passes through and mints nothing', async () => {
    let minted = 0
    const ready = { kind: 'ready', url: 'wss://x/', headers: undefined } as const
    expect(
      await openableEndpoint(ready, async () => {
        minted++
        return 't'
      }),
    ).toBe(ready)
    expect(minted).toBe(0)
  })
  it('a failed mint is the cross-origin error', async () => {
    const opened = await openableEndpoint(ticketEndpoint, async () => {
      throw new Error('no')
    })
    expect(opened).toEqual({ kind: 'cross-origin' })
  })
  it('a mint the SDK never sent is a hub out of reach, not a missing permission', async () => {
    const opened = await openableEndpoint(ticketEndpoint, async () => {
      throw Object.assign(new Error('not sent'), { code: 'HUB_NOT_CONNECTED' })
    })
    expect(opened).toEqual({ kind: 'unreachable' })
  })
  it('mints for the net-tools terminal route through the hub call', async () => {
    const calls: unknown[][] = []
    const ticket = await mintTerminalTicket({
      mutate: async (...args: unknown[]) => {
        calls.push(args)
        return { ticket: 'tk', expiresAt: 1 }
      },
    })
    expect(ticket).toBe('tk')
    expect(calls).toEqual([
      ['auth', 'mintSocketTicket', { addonId: 'net-tools', prefix: 'terminal' }],
    ])
  })
  it('an answer without a ticket is an error', async () => {
    await expect(mintTerminalTicket({ mutate: async () => ({}) })).rejects.toThrow()
  })
})

describe('the terminal connector', () => {
  const ticketEndpoint = { kind: 'ticket', url: 'wss://h/addon/net-tools/terminal/?a=1' } as const
  function rig() {
    let release: (t: string) => void = () => {}
    const opened: string[] = []
    const connector = createTerminalConnector({
      mint: () => new Promise<string>((r) => (release = r)),
      open: (e) => opened.push(e.url),
      onCrossOrigin: () => {},
      onEvent: () => {},
    })
    return { connector, opened, release: (t: string) => release(t) }
  }
  it('opens the socket when the mint answers', async () => {
    const r = rig()
    const done = r.connector.connect(ticketEndpoint)
    r.release('t1')
    await done
    expect(r.opened).toEqual(['wss://h/addon/net-tools/terminal/?a=1&ticket=t1'])
  })
  it('opens no socket when the tab is disposed while the ticket is minting', async () => {
    const r = rig()
    const done = r.connector.connect(ticketEndpoint)
    r.connector.dispose()
    r.release('t1')
    await done
    expect(r.opened).toEqual([])
  })

  /** A connector whose hub is away, feeding the shell's own machine as the tab does. */
  function awayRig(start: ShellState) {
    let refuse: () => void = () => {}
    const crossOrigin: boolean[] = []
    const steps: ShellStep[] = []
    const connector = createTerminalConnector({
      mint: () =>
        new Promise<string>((_resolve, reject) => {
          refuse = () => reject(Object.assign(new Error('not sent'), { code: 'HUB_NOT_CONNECTED' }))
        }),
      open: () => {},
      onCrossOrigin: (value) => crossOrigin.push(value),
      onEvent: (event) => steps.push(stepShell(start, shellEventOf(event))),
    })
    return { connector, crossOrigin, steps, refuse: () => refuse() }
  }
  it('a shell being re-attached while the hub is away tries again, with no dead end', async () => {
    const r = awayRig({ ...initialShell(), sessionId: 's-1', sessionAware: true, graceMs: 60_000 })
    const done = r.connector.connect(ticketEndpoint)
    r.refuse()
    await done
    expect(r.crossOrigin).toEqual([false])
    expect(r.steps.map((step) => step.effect)).toEqual([
      { kind: 'dial-attach', sessionId: 's-1', delayMs: 1_000 },
    ])
  })
  it('a new shell asked for while the hub is away is closed, so Reconnect is offered', async () => {
    const r = awayRig(initialShell())
    const done = r.connector.connect(ticketEndpoint)
    r.refuse()
    await done
    expect(r.crossOrigin).toEqual([false])
    expect(r.steps.map((step) => step.state.phase)).toEqual(['closed'])
  })
  it('says nothing about an unreachable hub once the tab is disposed', async () => {
    const r = awayRig(initialShell())
    const done = r.connector.connect(ticketEndpoint)
    r.connector.dispose()
    r.refuse()
    await done
    expect(r.steps).toEqual([])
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

const HUB_SESSION = {
  type: 'session',
  sessionId: 's-1',
  graceMs: 1000,
  tailBytes: 1024,
  limits: { perHost: 3, perUser: 4, hub: 8 },
}

describe('the session frames on the client', () => {
  it('reports the open, every hub frame and the close, in order, to the session machine', () => {
    const socket = new FakeSocket()
    const seen: string[] = []
    createTerminalClient(socket, {
      onOutput: () => undefined,
      onState: () => undefined,
      onEvent: (e) => seen.push(e.type === 'frame' ? `frame:${e.frame.kind}` : e.type),
    })
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify(HUB_SESSION),
    })
    socket.onmessage?.({ data: JSON.stringify({ type: 'exit', code: 0 }) })
    socket.onclose?.({ code: 1000 })
    expect(seen).toEqual(['open', 'frame:session', 'frame:exit', 'closed'])
  })

  it('a session frame is not an end: the state stays open', () => {
    const { socket, states } = start()
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify(HUB_SESSION),
    })
    expect(states.map((s) => s.kind)).toEqual(['open'])
  })

  it('end() sends the explicit close control; close() only lets go (the shell detaches)', () => {
    const a = start()
    a.socket.onopen?.()
    a.client.end()
    expect(a.socket.sent).toContain(JSON.stringify({ type: 'close' }))
    const b = start()
    b.socket.onopen?.()
    b.client.close()
    expect(b.socket.sent).not.toContain(JSON.stringify({ type: 'close' }))
  })

  it('a re-attach dials by session id, a new shell by host', () => {
    const base = {
      hubUrl: (path: string) => `https://hub.example${path}`,
      headers: () => undefined,
      hostId: 'h1',
      cols: 80,
      rows: 24,
      web: false,
      pageOrigin: null,
    }
    const fresh = terminalEndpoint(base)
    const attach = terminalEndpoint({ ...base, sessionId: 's-1' })
    expect(fresh.kind === 'ready' ? fresh.url : '').toContain('hostId=h1')
    expect(attach.kind === 'ready' ? attach.url : '').toContain('sessionId=s-1')
    expect(attach.kind === 'ready' ? attach.url : '').not.toContain('hostId')
  })

  it('names the new refusals', () => {
    expect(terminalRefusalKey('session-gone')).toBe('net.terminal.sessionEnded')
    expect(terminalRefusalKey('taken-over')).toBe('net.terminal.takenOver')
    expect(terminalRefusalKey('too-many-terminals-host')).toBe('net.terminal.refusal.tooManyOnHost')
  })
})
