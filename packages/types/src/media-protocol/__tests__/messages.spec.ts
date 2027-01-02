import { describe, expect, it } from 'vitest'
import { MEDIA_CLOSE_CODES, mediaByeReasonOf } from '../close.js'
import { decodeMediaMessage, encodeMediaMessage, wrapMediaRun } from '../header.js'
import {
  decodeHubMessage,
  featuresKnownBy,
  type HubMessage,
  MEDIA_FEATURES,
} from '../hub-messages.js'
import { MEDIA_TEXT_MAX_CHARS } from '../limits.js'
import { encodeMediaText } from '../message-text.js'
import { decodePageMessage, type PageMessage } from '../page-messages.js'

const PAGE: readonly PageMessage[] = [
  { t: 'hello', caps: ['media-source'] },
  { t: 'ping', id: 7 },
  { t: 'bye', reason: 'normal' },
  {
    t: 'open',
    stream: 1,
    camera: 12,
    start: { kind: 'live', intent: 'play' },
    profile: 'low',
    accept: { yes: ['avc1.4d001e'], no: ['hvc1.1.6.L120.90'] },
    audio: true,
    talk: false,
  },
  {
    t: 'open',
    stream: 2,
    camera: 12,
    start: { kind: 'recorded', atMs: 1_800_000_000_000 },
    profile: 'auto',
    accept: { yes: [], no: [] },
    audio: false,
    talk: false,
  },
  {
    t: 'open',
    stream: 3,
    camera: 12,
    start: { kind: 'clip', clipId: 'c-1', provider: 'example', offsetMs: 0 },
    profile: 'high',
    accept: { yes: [], no: [] },
    audio: false,
    talk: false,
  },
  { t: 'close', stream: 1 },
  { t: 'ack', stream: 1, seq: 0xffffffff, bufferMs: 240 },
  { t: 'setProfile', stream: 1, profile: 'high' },
  { t: 'setAudio', stream: 1, on: true },
  { t: 'keyframe', stream: 1 },
  { t: 'warm', stream: 1, atMs: 5 },
  { t: 'scrubStart', stream: 1, dragId: 'd1' },
  { t: 'scrubTo', stream: 1, atMs: 5, mode: 'coarse', velocity: -120.5 },
  { t: 'scrubCommit', stream: 1, atMs: 5, dragId: 'd1' },
  { t: 'seek', stream: 1, atMs: 5 },
  { t: 'setRate', stream: 1, rate: -8 },
  { t: 'pause', stream: 1 },
  { t: 'resume', stream: 1 },
  { t: 'step', stream: 1, dir: -1, stepId: 's1' },
  { t: 'goLive', stream: 1 },
  { t: 'talk.start', stream: 1, talkSid: 'sid' },
  { t: 'talk.stop', stream: 1 },
  {
    t: 'open',
    stream: 4,
    camera: 12,
    start: { kind: 'live', intent: 'play' },
    profile: 'auto',
    accept: { yes: ['avc1.4d001e'], no: [] },
    view: { width: 390, height: 219.5 },
    audio: false,
    talk: false,
  },
  { t: 'accept', stream: 4, yes: ['avc1.640033'], no: ['hvc1.1.6.L120.90'] },
]
const HUB: readonly HubMessage[] = [
  { t: 'welcome', limits: { streams: 4 } },
  { t: 'welcome', limits: { streams: 4 }, features: ['auto'] },
  { t: 'pong', id: 7 },
  { t: 'bye', reason: 'access-changed' },
  { t: 'clock', stream: 1, run: 2, atMs: 1_700_000_000_000, timeMs: 4_200 },
  {
    t: 'opened',
    stream: 1,
    profiles: ['high', 'low'],
    served: 'low',
    codecPath: 'as-is',
    reduced: null,
    audio: true,
    talk: false,
    recorded: true,
  },
  { t: 'refused', stream: 1, command: 'open', reason: 'busy', fallback: true },
  {
    t: 'refused',
    stream: 1,
    command: 'open',
    reason: 'codec-unasked',
    fallback: false,
    codec: 'hvc1.1.6.L120.90',
  },
  {
    t: 'refused',
    stream: 1,
    command: 'open',
    reason: 'battery-asleep',
    fallback: false,
    wakeable: true,
    retryAfterS: 30,
  },
  { t: 'state', stream: 1, state: 'waking' },
  { t: 'state', stream: 1, state: 'converting' },
  { t: 'state', stream: 1, state: 'live', cmd: 7 },
  { t: 'attach', stream: 1, burstMs: 800, burstBytes: 45_000, drainMs: 12, source: 'current-gop' },
  {
    t: 'run',
    stream: 1,
    run: 2,
    source: 'recorded',
    atMs: 1_800_000_000_000,
    rate: -8,
    ptsBase: 4000,
  },
  { t: 'profile', stream: 1, served: 'mid', codecPath: 'converted', reduced: 'detection-busy' },
  { t: 'profile', stream: 1, served: 'high', codecPath: 'converted', reduced: 'conversion-failed' },
  {
    t: 'opened',
    stream: 4,
    profiles: ['high', 'low'],
    served: 'low',
    codecPath: 'as-is',
    reduced: null,
    auto: { step: 'low', why: 'start' },
    audio: false,
    talk: false,
    recorded: false,
  },
  {
    t: 'profile',
    stream: 4,
    served: 'low',
    codecPath: 'converted',
    reduced: 'link-slow',
    auto: { step: 'smallest', why: 'link-behind' },
  },
  {
    t: 'profile',
    stream: 4,
    served: 'low',
    codecPath: 'as-is',
    reduced: null,
    auto: { step: 'low', why: 'codec-unasked', codec: 'avc1.640033' },
  },
  { t: 'drop', stream: 1, pictures: 12, durationMs: 480 },
  { t: 'gap', stream: 1, atMs: 5, nextAtMs: null },
  { t: 'ended', stream: 1, reason: 'source-lost', fallback: true },
  {
    t: 'clipInfo',
    stream: 1,
    durationMs: 45_000,
    audio: false,
    audioReason: 'no-track',
    incomplete: 'stream-short',
  },
  {
    t: 'clipInfo',
    stream: 1,
    durationMs: null,
    audio: true,
    audioReason: null,
    incomplete: null,
    seekBack: true,
    drag: false,
    rates: [0.25, 0.5, 1],
  },
  { t: 'audio', stream: 1, on: false, reason: 'rate' },
  { t: 'talk.started', stream: 1 },
  { t: 'talk.refused', stream: 1, reason: 'busy' },
  { t: 'talk.ack', stream: 1, seq: 9 },
  { t: 'talk.ended', stream: 1, reason: 'silence' },
]

describe('text messages', () => {
  it.each(
    PAGE.map((message) => [message.t, message] as const),
  )('page: %s goes there and back', (_, message) => {
    expect(decodePageMessage(encodeMediaText(message))).toEqual({ ok: true, value: message })
  })
  it.each(
    HUB.map((message) => [message.t, message] as const),
  )('hub: %s goes there and back', (_, message) => {
    expect(decodeHubMessage(encodeMediaText(message))).toEqual({ ok: true, value: message })
  })

  it('writes the golden text of an open', () => {
    expect(encodeMediaText(PAGE[7] ?? { t: 'ping', id: 0 })).toBe(
      '{"t":"ack","stream":1,"seq":4294967295,"bufferMs":240}',
    )
  })

  it('takes the largest open a page can write', () => {
    const codecs = Array.from({ length: 32 }, () => '"'.repeat(64))
    const text = encodeMediaText({
      t: 'open',
      stream: 65535,
      camera: Number.MAX_SAFE_INTEGER,
      start: { kind: 'clip', clipId: 'c'.repeat(1024), provider: 'p'.repeat(256), offsetMs: 0 },
      profile: 'auto',
      accept: { yes: codecs, no: codecs },
      audio: true,
      talk: true,
    })
    expect(text.length).toBeLessThan(MEDIA_TEXT_MAX_CHARS)
    expect(decodePageMessage(text).ok).toBe(true)
  })

  it.each([
    ['a line break', { clipId: 'a\nb' }],
    ['a zero', { clipId: 'a\u0000b' }],
    ['a sign that turns the text around', { clipId: 'a\u202eb' }],
    ['no id', { clipId: '' }],
    ['a provider with a space', { provider: 'a b' }],
    ['a provider that is a query', { provider: 'a?b=c' }],
  ])('takes no clip with %s, and says whose open it was', (_, over) => {
    const start = { kind: 'clip', clipId: 'c-1', provider: 'example', offsetMs: 0, ...over }
    const open = { ...PAGE.find(({ t }) => t === 'open'), start }
    expect(decodePageMessage(JSON.stringify(open))).toMatchObject({
      ok: false,
      reason: 'invalid',
      command: 'open',
      stream: 1,
    })
  })

  it('takes the ids providers really make', () => {
    const open = PAGE.find(({ t }) => t === 'open')
    for (const clipId of ['native:x:onboard:0:/mnt/sd/2026/clip 1.mp4', 'día-ü-日']) {
      const start = { kind: 'clip', clipId, provider: '@dominevo/addon-example', offsetMs: 0 }
      expect(decodePageMessage(JSON.stringify({ ...open, start })).ok).toBe(true)
    }
  })

  it('hands back what is needed to answer a message it does not know, or cannot take', () => {
    expect(decodePageMessage('{"t":"zoom","stream":3}')).toEqual({
      ok: false,
      reason: 'unknown-message',
      command: 'zoom',
      stream: 3,
    })
    expect(decodePageMessage('{"t":"setProfile","stream":3,"profile":"ultra"}')).toEqual({
      ok: false,
      reason: 'invalid',
      field: 'profile',
      command: 'setProfile',
      stream: 3,
    })
    for (const stream of ['0', '65536', '"3"', '1.5', 'null']) {
      expect(decodePageMessage(`{"t":"zoom","stream":${stream}}`)).toEqual({
        ok: false,
        reason: 'unknown-message',
        command: 'zoom',
      })
    }
    const long = decodePageMessage(JSON.stringify({ t: 'z'.repeat(500), stream: 3 }))
    if (long.ok || long.command === undefined || long.stream === undefined)
      throw new Error('no answer')
    const answer: HubMessage = {
      t: 'refused',
      stream: long.stream,
      command: long.command,
      reason: 'command-unsupported',
      fallback: true,
    }
    expect(long.command).toBe('z'.repeat(64))
    expect(decodeHubMessage(encodeMediaText(answer))).toEqual({ ok: true, value: answer })
  })

  it.each([
    { t: 'seek', atMs: 5 },
    { t: 'scrubTo', atMs: 5 },
    { t: 'scrubCommit', atMs: 5 },
    { t: 'step', dir: 1 },
    { t: 'goLive' },
    { t: 'setRate', rate: 2 },
    { t: 'pause' },
    { t: 'resume' },
  ])('$t has a number that its answer repeats, and does without one', (command) => {
    const decoded = (cmd: unknown): unknown => {
      const result = decodePageMessage(JSON.stringify({ ...command, stream: 1, cmd }))
      return result.ok && 'cmd' in result.value ? result.value.cmd : undefined
    }
    expect([0, 7, 0xffff_ffff].map(decoded)).toEqual([0, 7, 0xffff_ffff])
    // The command counts, whatever the number is.
    for (const cmd of [-1, 0x1_0000_0000, 1.5, '7', null, undefined]) {
      expect(decoded(cmd)).toBeUndefined()
      const text = JSON.stringify({ ...command, stream: 1, cmd })
      expect(decodePageMessage(text)).toMatchObject({ ok: true, value: command })
    }
  })

  it('the four answers carry the number of the command', () => {
    const answers: readonly HubMessage[] = [
      { t: 'run', stream: 1, run: 2, source: 'recorded', atMs: 5, rate: 1, ptsBase: 0, cmd: 7 },
      { t: 'gap', stream: 1, atMs: 5, nextAtMs: null, cmd: 7 },
      { t: 'ended', stream: 1, reason: 'recording-end', fallback: false, cmd: 7 },
      { t: 'refused', stream: 1, command: 'seek', reason: 'bad-request', fallback: false, cmd: 7 },
    ]
    for (const value of answers) {
      expect(decodeHubMessage(encodeMediaText(value))).toEqual({ ok: true, value })
    }
    // Also a command that cannot be read is answered by its number.
    expect(decodePageMessage('{"t":"seek","stream":1,"atMs":-1,"cmd":7}')).toMatchObject({
      ok: false,
      command: 'seek',
      cmd: 7,
    })
  })

  it('ignores fields it does not know', () => {
    expect(decodeHubMessage('{"t":"pong","id":1,"later":true}')).toEqual({
      ok: true,
      value: { t: 'pong', id: 1 },
    })
  })

  it('keeps an `opened` with words newer than the reader', () => {
    const later = {
      t: 'opened',
      stream: 1,
      profiles: ['ultra', 'low', 'high'],
      served: 'ultra',
      codecPath: 'repackaged',
      reduced: 'moon-phase',
      audio: true,
      talk: false,
      recorded: true,
    }
    expect(decodeHubMessage(JSON.stringify(later))).toEqual({
      ok: true,
      value: {
        ...later,
        profiles: ['high', 'low'],
        served: 'other',
        codecPath: 'other',
        reduced: 'other',
      },
    })
  })

  it('writes the golden text of a welcome, and reads one of an older hub', () => {
    const golden = '{"t":"welcome","limits":{"streams":4},"features":["auto"]}'
    const welcome = { t: 'welcome', limits: { streams: 4 }, features: ['auto'] } as const
    expect(encodeMediaText({ ...welcome, features: ['auto'] })).toBe(golden)
    expect(decodeHubMessage(golden)).toEqual({ ok: true, value: welcome })
    const older = decodeHubMessage('{"t":"welcome","limits":{"streams":4}}')
    expect(older).toEqual({ ok: true, value: { t: 'welcome', limits: { streams: 4 } } })
  })

  it.each([
    // How a page from before `sound` reads it, too.
    ['a word it does not know', ['moon', 'auto'], ['auto']],
    ['sound', ['auto', 'sound'], ['auto', 'sound']],
    ['none it knows', ['moon'], []],
    ['recordings beside it', ['auto', 'recorded'], ['auto', 'recorded']],
    ['as many as there may be', Array.from({ length: 32 }, () => 'm'.repeat(64)), []],
    ['too many', Array.from({ length: 33 }, () => 'auto'), undefined],
    ['one that is too long', ['auto', 'm'.repeat(65)], undefined],
    ['something else', 'auto', undefined],
  ])('keeps a welcome whose features have %s', (_, features, read) => {
    const result = decodeHubMessage(
      JSON.stringify({ t: 'welcome', limits: { streams: 4 }, features }),
    )
    expect(result).toEqual({
      ok: true,
      value: { t: 'welcome', limits: { streams: 4 }, features: read },
    })
  })

  it('a page from before the recordings, talk and clips leaves their words out and keeps the rest', () => {
    const golden =
      '{"t":"welcome","limits":{"streams":4},"features":["auto","sound","recorded","talk","clips","sound-only","sound-clock","values","auto-hold"]}'
    const features = [...MEDIA_FEATURES]
    expect(encodeMediaText({ t: 'welcome', limits: { streams: 4 }, features })).toBe(golden)
    expect(featuresKnownBy(['auto']).parse(JSON.parse(golden).features)).toEqual(['auto'])
  })

  it('writes the golden texts of "Automatic"', () => {
    const golden =
      '{"t":"profile","stream":4,"served":"low","codecPath":"as-is","reduced":null,' +
      '"auto":{"step":"low","why":"detection-busy"}}'
    const decoded = decodeHubMessage(golden)
    expect(decoded).toMatchObject({ ok: true, value: { auto: { step: 'low' } } })
    if (decoded.ok) expect(encodeMediaText(decoded.value)).toBe(golden)
    expect(encodeMediaText({ t: 'accept', stream: 4, yes: ['avc1.640033'], no: [] })).toBe(
      '{"t":"accept","stream":4,"yes":["avc1.640033"],"no":[]}',
    )
  })

  it('a step or a reason newer than the reader, or an `auto` it cannot read, costs nothing else', () => {
    const kept = { t: 'profile', stream: 4, served: 'low', codecPath: 'as-is', reduced: null }
    expect(
      decodeHubMessage(JSON.stringify({ ...kept, auto: { step: 'tiny', why: 'moon-phase' } })),
    ).toEqual({ ok: true, value: { ...kept, auto: { step: 'other', why: 'other' } } })
    expect(decodeHubMessage(JSON.stringify({ ...kept, auto: 7 }))).toEqual({
      ok: true,
      value: kept,
    })
  })

  it('keeps an `open` without a size it cannot use', () => {
    const open = PAGE[3]
    const text = JSON.stringify({ ...open, view: { width: 0, height: 100 } })
    expect(decodePageMessage(text)).toEqual({ ok: true, value: open })
  })

  it('keeps a `run` whose source is newer than the reader', () => {
    const later = { t: 'run', stream: 1, run: 1, source: 'prebuffer', atMs: 0, rate: 1, ptsBase: 0 }
    expect(decodeHubMessage(JSON.stringify(later))).toEqual({
      ok: true,
      value: { ...later, source: 'other' },
    })
  })

  it.each([
    ['codec', ''],
    ['codec', 7],
    ['retryAfterS', 0],
    ['retryAfterS', 'soon'],
    ['wakeable', 'yes'],
  ])('keeps a refusal without its unusable %s (%j)', (field, value) => {
    const kept = { t: 'refused', stream: 1, command: 'open', reason: 'busy', fallback: true }
    const result = decodeHubMessage(JSON.stringify({ ...kept, [field]: value }))
    expect(result).toEqual({ ok: true, value: kept })
  })

  it('keeps a gesture without the parts that are only for the log', () => {
    expect(
      decodePageMessage('{"t":"scrubTo","stream":1,"atMs":5,"mode":"later","velocity":"x"}'),
    ).toEqual({
      ok: true,
      value: { t: 'scrubTo', stream: 1, atMs: 5 },
    })
    expect(decodePageMessage('{"t":"scrubCommit","stream":1,"atMs":5,"dragId":""}')).toEqual({
      ok: true,
      value: { t: 'scrubCommit', stream: 1, atMs: 5 },
    })
  })

  it('writes a run number as the binary header does', () => {
    const run = 65536 + 3
    const text = decodeHubMessage(
      encodeMediaText({ t: 'run', stream: 1, run, source: 'live', atMs: 0, rate: 1, ptsBase: 0 }),
    )
    const binary = decodeMediaMessage(
      encodeMediaMessage(
        { kind: 'voice', seq: 0, timeMs: 0, epoch: 0, run, stream: 1 },
        Uint8Array.of(1),
      ),
    )
    expect(text).toMatchObject({ ok: true, value: { run: 3 } })
    expect(binary).toMatchObject({ ok: true, value: { header: { run: 3 } } })
    expect(wrapMediaRun(run)).toBe(3)
  })

  it('keeps a refusal whose reason is newer than the reader', () => {
    expect(
      decodeHubMessage(
        '{"t":"refused","stream":1,"command":"open","reason":"moon-phase","fallback":true}',
      ),
    ).toEqual({
      ok: true,
      value: { t: 'refused', stream: 1, command: 'open', reason: 'other', fallback: true },
    })
    expect(decodeHubMessage('{"t":"bye","reason":"moon-phase"}')).toEqual({
      ok: true,
      value: { t: 'bye', reason: 'other' },
    })
    expect(decodeHubMessage('{"t":"bye","reason":7}').ok).toBe(false)
  })

  it.each([
    ['not json', '{', 'not-json'],
    ['a list', '[]', 'invalid'],
    ['null', 'null', 'invalid'],
    ['no name', '{}', 'invalid'],
    ['stream 0', '{"t":"close","stream":0}', 'invalid'],
    ['stream over 16 bits', '{"t":"close","stream":65536}', 'invalid'],
    ['a stream as text', '{"t":"close","stream":"1"}', 'invalid'],
    ['a rate of 0', '{"t":"setRate","stream":1,"rate":0}', 'invalid'],
    ['a rate below a quarter', '{"t":"setRate","stream":1,"rate":0.1}', 'invalid'],
    ['a step of 2', '{"t":"step","stream":1,"dir":2}', 'invalid'],
    [
      'a clip without its offset',
      '{"t":"open","stream":1,"camera":1,"start":{"kind":"clip","clipId":"c","provider":"p"},"profile":"low","accept":{"yes":[],"no":[]},"audio":false,"talk":false}',
      'invalid',
    ],
    [
      'a codec with a line break',
      '{"t":"open","stream":1,"camera":1,"start":{"kind":"live","intent":"play"},"profile":"low","accept":{"yes":["a\\nb"],"no":[]},"audio":false,"talk":false}',
      'invalid',
    ],
    ['a message over the limit', `"${' '.repeat(MEDIA_TEXT_MAX_CHARS)}"`, 'too-large'],
  ])('refuses %s', (_, text, reason) => {
    expect(decodePageMessage(text)).toMatchObject({ ok: false, reason })
  })

  it('names the field that is wrong and never repeats its value', () => {
    expect(decodePageMessage('{"t":"talk.start","stream":1,"talkSid":7}')).toEqual({
      ok: false,
      reason: 'invalid',
      field: 'talkSid',
      command: 'talk.start',
      stream: 1,
    })
  })
})

describe('close codes', () => {
  it('carry the same reason as the message, one code each', () => {
    const codes = Object.values(MEDIA_CLOSE_CODES)
    expect(new Set(codes).size).toBe(codes.length)
    expect(MEDIA_CLOSE_CODES['access-changed']).toBe(4001)
    for (const code of codes) expect(code === 1000 || (code >= 4000 && code <= 4999)).toBe(true)
    for (const [reason, code] of Object.entries(MEDIA_CLOSE_CODES)) {
      expect(mediaByeReasonOf(code)).toBe(reason)
    }
    expect(mediaByeReasonOf(4001)).toBe('access-changed')
    // Not `normal`: that is the answer to the page's own `bye`, and nobody connects again after it.
    expect(mediaByeReasonOf(4007)).toBe('ids-used-up')
    expect(mediaByeReasonOf(1006)).toBeNull()
  })
})
