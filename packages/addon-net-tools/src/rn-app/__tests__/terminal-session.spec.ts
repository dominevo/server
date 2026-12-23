import { describe, expect, it } from 'vitest'
import {
  initialShell,
  releaseAction,
  shellEventOf,
  restoreShell,
  retryDelayMs,
  stepShell,
  type ShellEvent,
  type ShellState,
} from '../terminal-session.js'
import type { WireFrame } from '../terminal-wire.js'

const GRACE = 600_000
const SESSION: WireFrame = {
  kind: 'session',
  sessionId: 's-1',
  graceMs: GRACE,
  limits: { perHost: 3, perUser: 4, hub: 8 },
}
const error = (reason: string): ShellEvent => ({
  type: 'frame',
  frame: { kind: 'error', reason, detail: null },
})

function run(events: readonly ShellEvent[], from: ShellState = initialShell()) {
  let state = from
  let effect = stepShell(state, { type: 'dial', attach: false }).effect
  state = stepShell(state, { type: 'dial', attach: false }).state
  for (const event of events) {
    const step = stepShell(state, event)
    state = step.state
    effect = step.effect
  }
  return { state, effect }
}

const ATTACH_FRAME: WireFrame = {
  kind: 'attached',
  sessionId: 's-1',
  replayedBytes: 12,
  truncated: false,
}
const EXIT_FRAME: WireFrame = { kind: 'exit', code: 0, signal: null }

describe('a shell the hub ended', () => {
  it('a re-attach to a shell that already exited (attached, exit, close) ends as exited', () => {
    const attaching = stepShell(live(), { type: 'closed', now: 1_000 }).state
    let state = stepShell(attaching, { type: 'dial', attach: true }).state
    for (const event of [
      { type: 'open' },
      { type: 'frame', frame: ATTACH_FRAME },
      { type: 'frame', frame: EXIT_FRAME },
      { type: 'closed', now: 2_000 },
    ] as const)
      state = stepShell(state, event).state
    expect(state.phase).toBe('ended')
    expect(state.exit).toEqual({ code: 0, signal: null })
    expect(state.sessionId).toBeNull()
  })

  it.each([
    'bad-control',
    'shell-error',
    'protocol',
  ])('an error frame (%s) then the close ends the shell, never a re-attach', (reason) => {
    let step = stepShell(live(), error(reason))
    step = stepShell(step.state, { type: 'closed', now: 3_000 })
    expect(step.state.phase).toBe('refused')
    expect(step.state.sessionId).toBeNull()
    expect(step.effect).toEqual({ kind: 'none' })
  })
})

const live = (): ShellState => run([{ type: 'open' }, { type: 'frame', frame: SESSION }]).state

describe('a shell against the hub session frames', () => {
  it('learns its session id, grace and limits from the first frame', () => {
    const { state } = run([{ type: 'open' }, { type: 'frame', frame: SESSION }])
    expect(state.phase).toBe('open')
    expect(state.sessionId).toBe('s-1')
    expect(state.graceMs).toBe(GRACE)
    expect(state.limits).toEqual({ perHost: 3, perUser: 4, hub: 8 })
    expect(state.sessionAware).toBe(true)
  })

  it('a drop with no exit frame re-attaches, after a short delay', () => {
    const { state, effect } = stepShell(live(), { type: 'closed', now: 1_000 })
    expect(state.phase).toBe('connecting')
    expect(state.attaching).toBe(true)
    expect(effect).toEqual({ kind: 'dial-attach', sessionId: 's-1', delayMs: retryDelayMs(1) })
  })

  it('keeps the first drop time, so a failing re-attach is bounded by the grace', () => {
    let step = stepShell(live(), { type: 'closed', now: 1_000 })
    step = stepShell(step.state, { type: 'closed', now: 5_000 })
    expect(step.state.droppedAt).toBe(1_000)
    step = stepShell(step.state, { type: 'closed', now: 1_000 + GRACE })
    expect(step.state.phase).toBe('gone')
    expect(step.effect).toEqual({ kind: 'none' })
  })

  it('stops retrying after a few failed attempts and offers Reconnect', () => {
    let step = stepShell(live(), { type: 'closed', now: 1_000 })
    for (let i = 0; i < 10; i++) step = stepShell(step.state, { type: 'closed', now: 2_000 + i })
    expect(step.state.phase).toBe('closed')
    expect(step.state.sessionId).toBe('s-1')
    expect(step.effect).toEqual({ kind: 'none' })
  })

  it('an attached frame ends the retry run', () => {
    let step = stepShell(live(), { type: 'closed', now: 1_000 })
    step = stepShell(step.state, { type: 'open' })
    step = stepShell(step.state, {
      type: 'frame',
      frame: { kind: 'attached', sessionId: 's-1', replayedBytes: 5, truncated: true },
    })
    expect(step.state.phase).toBe('open')
    expect(step.state.attempts).toBe(0)
    expect(step.state.droppedAt).toBeNull()
    expect(step.state.truncated).toBe(true)
  })

  it('a close AFTER an exit frame is an exit, never a re-attach', () => {
    const exited = stepShell(live(), {
      type: 'frame',
      frame: { kind: 'exit', code: 0, signal: null },
    })
    expect(exited.state.phase).toBe('ended')
    const closed = stepShell(exited.state, { type: 'closed', now: 5 })
    expect(closed.state.phase).toBe('ended')
    expect(closed.effect).toEqual({ kind: 'none' })
    expect(closed.state.sessionId).toBeNull()
  })

  it('an exit replayed on a re-attach ends the shell the same way', () => {
    let step = stepShell(live(), { type: 'closed', now: 1_000 })
    step = stepShell(step.state, { type: 'open' })
    step = stepShell(step.state, {
      type: 'frame',
      frame: { kind: 'exit', code: 3, signal: null },
    })
    expect(step.state.phase).toBe('ended')
    expect(step.state.exit).toEqual({ code: 3, signal: null })
  })

  it('session-gone shows the ended view and never dials by itself', () => {
    const step = stepShell(live(), error('session-gone'))
    expect(step.state.phase).toBe('gone')
    expect(step.state.sessionId).toBeNull()
    expect(step.effect).toEqual({ kind: 'none' })
    const fresh = stepShell(step.state, { type: 'new-shell' })
    expect(fresh.effect).toEqual({ kind: 'dial-new' })
  })

  it('session-not-yours is also an ended session, and forgets the id', () => {
    const step = stepShell(live(), error('session-not-yours'))
    expect(step.state.phase).toBe('gone')
    expect(step.state.reason).toBe('session-not-yours')
    expect(step.state.sessionId).toBeNull()
    expect(step.effect).toEqual({ kind: 'none' })
  })

  it('taken-over keeps the session and waits for Take back', () => {
    const step = stepShell(live(), error('taken-over'))
    expect(step.state.phase).toBe('taken-over')
    expect(step.state.sessionId).toBe('s-1')
    expect(step.effect).toEqual({ kind: 'none' })
    // The close that follows the frame does not start a re-attach.
    expect(stepShell(step.state, { type: 'closed', now: 9 }).effect).toEqual({ kind: 'none' })
    const back = stepShell(step.state, { type: 'take-back' })
    expect(back.effect).toEqual({ kind: 'dial-attach', sessionId: 's-1', delayMs: 0 })
    expect(back.state.phase).toBe('connecting')
  })

  it.each([
    'too-many-terminals-host',
    'too-many-terminals-user',
    'too-many-terminals',
  ])('a limit refusal (%s) is a refusal that names its reason, no retry', (reason) => {
    const step = stepShell(initialShell(), error(reason))
    expect(step.state.phase).toBe('refused')
    expect(step.state.reason).toBe(reason)
    expect(step.effect).toEqual({ kind: 'none' })
  })

  it('no session frame (an older hub): a drop is a plain close, Reconnect opens a new shell', () => {
    const open = run([{ type: 'open' }]).state
    expect(open.sessionAware).toBe(false)
    const closed = stepShell(open, { type: 'closed', now: 1 })
    expect(closed.state.phase).toBe('closed')
    expect(closed.state.opened).toBe(true)
    expect(closed.effect).toEqual({ kind: 'none' })
    expect(stepShell(closed.state, { type: 'reconnect' }).effect).toEqual({ kind: 'dial-new' })
  })

  it('Reconnect on a session-aware shell re-attaches', () => {
    let step = stepShell(live(), { type: 'closed', now: 1_000 })
    for (let i = 0; i < 10; i++) step = stepShell(step.state, { type: 'closed', now: 2_000 + i })
    expect(stepShell(step.state, { type: 'reconnect' }).effect).toEqual({
      kind: 'dial-attach',
      sessionId: 's-1',
      delayMs: 0,
    })
  })
})

describe('a shell restored from the device', () => {
  const saved = { sessionId: 's-1', graceMs: GRACE, lastSeenAt: 10_000, end: null } as const

  it('with nothing saved, opens a new shell', () => {
    expect(restoreShell(null, 0).effect).toEqual({ kind: 'dial-new' })
  })

  it('within the grace, re-attaches', () => {
    const step = restoreShell(saved, 10_000 + GRACE - 1)
    expect(step.effect).toEqual({ kind: 'dial-attach', sessionId: 's-1', delayMs: 0 })
    expect(step.state.attaching).toBe(true)
  })

  it('past the grace, shows the ended view and never starts a shell', () => {
    const step = restoreShell(saved, 10_000 + GRACE + 1)
    expect(step.state.phase).toBe('gone')
    expect(step.effect).toEqual({ kind: 'none' })
  })

  it('a shell that had ended stays ended until New shell is pressed', () => {
    expect(restoreShell({ ...saved, sessionId: null, end: 'exited' }, 0).state.phase).toBe('ended')
    const gone = restoreShell({ ...saved, sessionId: null, end: 'gone' }, 0)
    expect(gone.state.phase).toBe('gone')
    expect(gone.effect).toEqual({ kind: 'none' })
  })
})

describe('leaving a terminal view', () => {
  it('the single-host page ends the shell on unmount, so a session-aware hub keeps no orphan', () => {
    expect(releaseAction(new Set(), 'legacy', true)).toBe('end')
  })
  it('a multi-host shell only detaches on unmount, so it can re-attach', () => {
    expect(releaseAction(new Set(), 's1', false)).toBe('detach')
  })
  it('a shell the person closed is ended, once', () => {
    const requests = new Set(['s1'])
    expect(releaseAction(requests, 's1', false)).toBe('end')
    expect(requests.has('s1')).toBe(false)
    expect(releaseAction(requests, 's1', false)).toBe('detach')
  })
})

describe('the socket events reach the machine', () => {
  it('maps open, frame and closed one to one', () => {
    const frame: WireFrame = { kind: 'exit', code: 0, signal: null }
    expect(shellEventOf({ type: 'open' })).toEqual({ type: 'open' })
    expect(shellEventOf({ type: 'frame', frame })).toEqual({ type: 'frame', frame })
    expect(shellEventOf({ type: 'closed', now: 42 })).toEqual({ type: 'closed', now: 42 })
  })
})
