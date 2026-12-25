import { describe, expect, it } from 'vitest'
import { CAST_END_REASONS, CAST_REFUSALS, mediaCastCapability } from '@dominevo/types'
import {
  activeSession,
  ownSessionOn,
  parseUserId,
  castOffered,
  castRefusalKey,
  castEndKey,
  castTargetsView,
  CAST_START_REFUSALS,
  parseCastSession,
  parseCastStart,
  parseCastStop,
  parseCastTargets,
  remoteView,
  targetStatus,
  type CastSession,
  type CastTarget,
} from '../media-cast.js'
import { EN } from '../i18n/en.js'
import { IT } from '../i18n/it.js'
import { CAST_CAP, CAST_METHODS } from '../use-media-cast.js'
import { castPath, parseMediaPath } from '../media-routes.js'

const tv = (over: Partial<CastTarget> = {}): CastTarget => ({
  deviceId: 7,
  name: 'Living room TV',
  state: 'idle',
  awaitingFirstReading: false,
  busy: false,
  sessionId: null,
  ...over,
})
const session = (over: Partial<CastSession> = {}): CastSession => ({
  sessionId: 's1',
  itemId: 'm1',
  deviceId: 7,
  userId: 'u1',
  state: 'playing',
  positionMs: 60_000,
  durationMs: 6_000_000,
  startedAt: 10,
  endedReason: null,
  ...over,
})
const NONE: ReadonlyMap<number, string> = new Map()

describe('targetStatus', () => {
  it('a reachable idle TV is free', () => {
    expect(targetStatus(tv(), NONE)).toBe('free')
    expect(targetStatus(tv({ state: 'standby' }), NONE)).toBe('free')
  })
  it('a TV holding another playback is busy', () => {
    expect(targetStatus(tv({ busy: true, state: 'playing' }), NONE)).toBe('busy')
  })
  it('a TV playing something the home server did not start is busy too, never free', () => {
    expect(targetStatus(tv({ state: 'playing' }), NONE)).toBe('busy')
    expect(targetStatus(tv({ state: 'paused' }), NONE)).toBe('busy')
    expect(targetStatus(tv({ state: 'buffering' }), NONE)).toBe('busy')
    expect(targetStatus(tv({ state: 'on' }), NONE)).toBe('free')
  })
  it('a TV that gave no state is unreachable, not free', () => {
    expect(targetStatus(tv({ state: 'unknown' }), NONE)).toBe('unreachable')
    expect(targetStatus(tv({ state: 'off' }), NONE)).toBe('unreachable')
  })
  it('a TV that refused this file cannot play it', () => {
    expect(targetStatus(tv(), new Map([[7, 'audio-codec']]))).toBe('cannot')
    expect(targetStatus(tv(), new Map([[8, 'audio-codec']]))).toBe('free')
  })
})

describe('castTargetsView (an unanswered question is never "no TV")', () => {
  it('still asking is pending', () => {
    expect(castTargetsView({ isPending: true, isError: false, data: undefined })).toEqual({
      kind: 'pending',
    })
  })
  it('a failed read is unknown, with the last list kept out of sight', () => {
    expect(castTargetsView({ isPending: false, isError: true, data: undefined })).toEqual({
      kind: 'unknown',
    })
  })
  it('a hub without the service is absent', () => {
    expect(castTargetsView({ isPending: false, isError: false, data: null })).toEqual({
      kind: 'absent',
    })
  })
  it('an answered empty list is none, an answered list is the list', () => {
    expect(castTargetsView({ isPending: false, isError: false, data: [] })).toEqual({
      kind: 'none',
    })
    expect(castTargetsView({ isPending: false, isError: false, data: [tv()] })).toEqual({
      kind: 'list',
      targets: [tv()],
    })
  })
  it('the button is offered unless the hub answered that it has no such service', () => {
    expect(castOffered({ kind: 'pending' })).toBe(true)
    expect(castOffered({ kind: 'unknown' })).toBe(true)
    expect(castOffered({ kind: 'none' })).toBe(true)
    expect(castOffered({ kind: 'absent' })).toBe(false)
  })
})

describe('the words of a refusal', () => {
  it('every reason the hub can give has its own sentence in both languages', () => {
    const reasons = [...CAST_REFUSALS, ...CAST_START_REFUSALS]
    expect(reasons).toHaveLength(10)
    const keys = reasons.map(castRefusalKey)
    expect(new Set(keys).size).toBe(reasons.length)
    for (const key of keys) {
      expect(EN.strings[key], key).toBeTruthy()
      expect(IT.strings[key], key).toBeTruthy()
    }
  })
  it('a reason this app does not know is a plain "could not start"', () => {
    expect(castRefusalKey('something-new')).toBe('media.cast.refused.other')
  })
  it('every way a playback ends has its sentence', () => {
    for (const reason of CAST_END_REASONS) {
      const key = castEndKey(reason)
      expect(EN.strings[key], key).toBeTruthy()
      expect(IT.strings[key], key).toBeTruthy()
    }
  })
})

describe('parsing what the hub says', () => {
  it('reads the targets and drops a malformed one', () => {
    expect(parseCastTargets([tv(), { name: 'x' }, 4])).toEqual([tv()])
    const added = tv({ state: 'unknown', awaitingFirstReading: true })
    expect(parseCastTargets([added])).toEqual([added])
    const { awaitingFirstReading: _, ...older } = tv()
    expect(parseCastTargets([older])).toEqual([tv()])
    expect(parseCastTargets(null)).toBeNull()
    expect(parseCastTargets('x')).toBeNull()
  })
  it('reads a session', () => {
    expect(parseCastSession({ ...session(), extra: 1 })).toEqual(session())
    expect(parseCastSession({ sessionId: 's1' })).toBeNull()
  })
  it('reads a start: the session, or the reason of a refusal', () => {
    expect(parseCastStart({ ok: true, session: session() })).toEqual({
      ok: true,
      session: session(),
    })
    expect(parseCastStart({ ok: false, reason: 'busy' })).toEqual({ ok: false, reason: 'busy' })
    expect(parseCastStart(null)).toEqual({ ok: false, reason: 'unanswered' })
  })
  it('reads a stop with the position to continue from', () => {
    expect(parseCastStop({ ok: true, positionMs: 90_000 })).toBe(90_000)
    expect(parseCastStop({ ok: true, positionMs: null })).toBeNull()
    expect(parseCastStop({ ok: false, reason: 'not-found' })).toBeNull()
  })
})

describe('activeSession', () => {
  it("is this person's newest playback that has not ended", () => {
    const list = [
      session({ sessionId: 'old', startedAt: 1 }),
      session({ sessionId: 'new', startedAt: 9 }),
      session({ sessionId: 'over', startedAt: 20, state: 'ended', endedReason: 'finished' }),
    ]
    expect(activeSession(list, 'u1')?.sessionId).toBe('new')
    expect(activeSession([], 'u1')).toBeNull()
    expect(activeSession(undefined, 'u1')).toBeNull()
  })
  it("never takes another person's playback for mine (an administrator is listed everyone's)", () => {
    const list = [
      session({ sessionId: 'mine', startedAt: 1 }),
      session({ sessionId: 'theirs', startedAt: 9, userId: 'u2' }),
    ]
    expect(activeSession(list, 'u1')?.sessionId).toBe('mine')
    expect(activeSession(list, 'u3')).toBeNull()
  })
  it('while who is signed in is not known, nothing is mine', () => {
    expect(activeSession([session()], null)).toBeNull()
    expect(activeSession([session({ userId: '' })], '')).toBeNull()
  })
})

describe('ownSessionOn', () => {
  it("is this person's live playback on that TV, never someone else's nor an ended one", () => {
    const mine = session({ sessionId: 'mine', deviceId: 7 })
    const theirs = session({ sessionId: 'theirs', deviceId: 8, userId: 'u2' })
    const over = session({ sessionId: 'over', deviceId: 9, state: 'ended' })
    const list = [mine, theirs, over]
    expect(ownSessionOn(tv({ deviceId: 7 }), list, 'u1')?.sessionId).toBe('mine')
    expect(ownSessionOn(tv({ deviceId: 8 }), list, 'u1')).toBeNull()
    expect(ownSessionOn(tv({ deviceId: 9 }), list, 'u1')).toBeNull()
    expect(ownSessionOn(tv({ deviceId: 7 }), list, null)).toBeNull()
    expect(ownSessionOn(tv({ deviceId: 7 }), null, 'u1')).toBeNull()
  })
})

describe('parseUserId', () => {
  it('reads who is signed in, and nothing from an answer without an id', () => {
    expect(parseUserId({ id: 'u1', scope: 'full' })).toBe('u1')
    expect(parseUserId({ id: '' })).toBeNull()
    expect(parseUserId(null)).toBeNull()
    expect(parseUserId({ userId: 'u1' })).toBeNull()
  })
})

describe('remoteView', () => {
  it('a playing session offers pause and the seek', () => {
    expect(remoteView(session())).toEqual({
      toggle: 'pause',
      canSeek: true,
      waiting: false,
      ended: false,
      canContinueHere: true,
    })
  })
  it('a paused session offers play', () => {
    expect(remoteView(session({ state: 'paused' })).toggle).toBe('play')
  })
  it('a loading or buffering TV is waiting, and seeking waits too', () => {
    expect(remoteView(session({ state: 'loading', positionMs: null, durationMs: null }))).toEqual({
      toggle: 'pause',
      canSeek: false,
      waiting: true,
      ended: false,
      canContinueHere: true,
    })
    expect(remoteView(session({ state: 'buffering' })).waiting).toBe(true)
  })
  it('a title that played to its end offers nothing, not even "Continue here"', () => {
    expect(remoteView(session({ state: 'ended', endedReason: 'finished' }))).toEqual({
      toggle: null,
      canSeek: false,
      waiting: false,
      ended: true,
      canContinueHere: false,
    })
  })
  it('a session stopped or lost before its end can still continue here', () => {
    for (const endedReason of ['stopped', 'receiver-gone', 'load-failed'] as const)
      expect(remoteView(session({ state: 'ended', endedReason })).canContinueHere).toBe(true)
  })
})

describe('the capability the surface calls', () => {
  it('every method name resolves on the media-cast capability the hub serves', () => {
    expect(mediaCastCapability.name).toBe('media-cast')
    expect(CAST_CAP).toBe('mediaCast')
    const methods = Object.keys(mediaCastCapability.methods)
    for (const m of CAST_METHODS) expect(methods).toContain(m)
  })
})

describe('the remote has its own page', () => {
  it('a playback id makes a path that parses back', () => {
    expect(castPath('s 1')).toBe('/cast/s%201')
    expect(parseMediaPath(castPath('s 1'))).toEqual({ name: 'Cast', params: { id: 's 1' } })
  })
})
