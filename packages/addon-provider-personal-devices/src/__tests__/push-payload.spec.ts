import { describe, expect, it } from 'vitest'
import { EnvelopeKeyError } from '../push/envelope-encryptor.js'
import {
  type CanonicalNotification,
  NEUTRAL_ALERT_TITLE,
  PayloadTooLargeError,
  RELAY_PAYLOAD_BUDGET_BYTES,
  buildRelayPush,
  shrinkingPlaintexts,
} from '../push/push-payload.js'
import { openEnvelope, phoneKey } from './push-test-support.js'

const ROOT_KEYS = ['aps', 'e', 'a', 'n', 'f']
const APS_KEYS = ['alert', 'sound', 'thread-id', 'interruption-level', 'badge', 'mutable-content']

/** The relay's own shape rules (its payload validator), restated so a drift fails here. */
function relayProblems(payload: Record<string, unknown>): string[] {
  const problems: string[] = []
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 4096) problems.push('too big')
  for (const key of Object.keys(payload)) if (!ROOT_KEYS.includes(key)) problems.push(`root ${key}`)
  if (typeof payload.e !== 'string' || payload.e === '') problems.push('e')
  for (const key of ['a', 'n', 'f']) {
    if (key in payload && typeof payload[key] !== 'string') problems.push(`${key} not a string`)
  }
  const aps = payload.aps
  if (typeof aps !== 'object' || aps === null || Array.isArray(aps)) return [...problems, 'aps']
  for (const key of Object.keys(aps)) if (!APS_KEYS.includes(key)) problems.push(`aps.${key}`)
  if ('mutable-content' in aps === false || aps['mutable-content'] !== 1) problems.push('mutable')
  if (
    'interruption-level' in aps &&
    !['passive', 'active', 'time-sensitive'].includes(String(aps['interruption-level']))
  ) {
    problems.push('interruption-level')
  }
  const alert = 'alert' in aps ? aps.alert : null
  if (typeof alert !== 'object' || alert === null || Object.keys(alert).join() !== 'title') {
    problems.push('alert')
  }
  return problems
}

function notification(extra: Partial<CanonicalNotification> = {}): CanonicalNotification {
  return { body: 'Movimento 🚪', format: 'text', priority: 3, ...extra }
}

describe('buildRelayPush', () => {
  const key = phoneKey()

  it('names the key fingerprint it sealed for in the top-level f, within the budget', async () => {
    const built = await buildRelayPush({
      notification: notification({ title: 'Cancello' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-named',
      threadId: 'device-7',
    })
    expect(built.payload.f).toBe('fp-named')
    expect(relayProblems({ ...built.payload })).toEqual([])
    const long = await buildRelayPush({
      notification: notification({ body: 'x'.repeat(5000) }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-named',
      threadId: 'device-7',
    })
    expect(long.payload.f).toBe('fp-named')
    expect(Buffer.byteLength(JSON.stringify(long.payload), 'utf8')).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
  })

  it('builds a payload the relay accepts, with a neutral alert and the text only inside e', async () => {
    const built = await buildRelayPush({
      notification: notification({ title: 'Cancello', tag: 'gate', sound: 'ping.caf' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(relayProblems({ ...built.payload })).toEqual([])
    expect(built.payload.aps).toMatchObject({
      alert: { title: NEUTRAL_ALERT_TITLE },
      'mutable-content': 1,
      'thread-id': 'gate',
      'interruption-level': 'active',
      sound: 'ping.caf',
    })
    expect(JSON.stringify(built.payload)).not.toContain('Cancello')
    expect(JSON.stringify(built.payload)).not.toContain('Movimento')
    expect(openEnvelope(built.payload.e, key.privateKey)).toEqual({
      exp: built.expiration,
      tit: 'Cancello',
      bdy: 'Movimento 🚪',
    })
  })

  it('maps the canonical priority to the interruption level and the APNs priority, never critical', async () => {
    const levels = new Map<number, string>()
    for (const priority of [1, 2, 3, 4, 5]) {
      const built = await buildRelayPush({
        notification: notification({ priority }),
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp-test',
        threadId: 'device-7',
      })
      levels.set(priority, `${String(built.payload.aps['interruption-level'])}/${built.priority}`)
    }
    expect([...levels.values()]).toEqual([
      'passive/5',
      'passive/5',
      'active/10',
      'time-sensitive/10',
      'time-sensitive/10',
    ])
  })

  it('carries a live page as LIVE:<https url> beside the image, and refuses a non-https page', async () => {
    const build = async (live: string) =>
      openEnvelope(
        (
          await buildRelayPush({
            notification: notification({
              attachments: [
                { mediaType: 'live', url: live },
                { mediaType: 'image', url: 'https://hub.test/snap.jpg' },
              ],
            }),
            publicKeyJwk: key.jwk,
            keyFingerprint: 'fp-test',
            threadId: 'device-7',
          })
        ).payload.e,
        key.privateKey,
      ).att
    expect(await build('https://hub.test/live/1')).toEqual([
      'LIVE:https://hub.test/live/1',
      'IMAGE:https://hub.test/snap.jpg',
    ])
    expect(await build('http://hub.test/live/1')).toEqual(['IMAGE:https://hub.test/snap.jpg'])
    expect(await build('not a url')).toEqual(['IMAGE:https://hub.test/snap.jpg'])
  })

  it('carries a live grant as LIVE_GRANT:<https url> after the image, and refuses a non-https one', async () => {
    const build = async (grant: string, extra: Partial<CanonicalNotification> = {}) =>
      openEnvelope(
        (
          await buildRelayPush({
            notification: notification({
              attachments: [
                { mediaType: 'image', url: 'https://hub.test/snap.jpg' },
                { mediaType: 'live-grant', url: grant },
              ],
              ...extra,
            }),
            publicKeyJwk: key.jwk,
            keyFingerprint: 'fp-test',
            threadId: 'device-7',
          })
        ).payload.e,
        key.privateKey,
      ).att
    expect(await build('https://hub.test/addon/x/nc-action/live-1?exp=1&sig=a')).toEqual([
      'IMAGE:https://hub.test/snap.jpg',
      'LIVE_GRANT:https://hub.test/addon/x/nc-action/live-1?exp=1&sig=a',
    ])
    expect(await build('http://hub.test/g')).toEqual(['IMAGE:https://hub.test/snap.jpg'])
  })

  it('carries still, gif and video under the prefixes the phone parses (IMAGE, GIF, VIDEO), live last', async () => {
    const built = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'image', url: 'https://hub.test/a.jpg' },
          { mediaType: 'gif', url: 'https://hub.test/a.gif' },
          { mediaType: 'video', url: 'https://hub.test/a.mp4' },
          { mediaType: 'live-grant', url: 'https://hub.test/g' },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(openEnvelope(built.payload.e, key.privateKey).att).toEqual([
      'IMAGE:https://hub.test/a.jpg',
      'GIF:https://hub.test/a.gif',
      'VIDEO:https://hub.test/a.mp4',
      'LIVE_GRANT:https://hub.test/g',
    ])
  })

  it('drops media one at a time from the tail: with room for two, still and gif stay, video goes, actions stay', async () => {
    const pad = 'p'.repeat(750)
    const built = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'image', url: `https://hub.test/${pad}.jpg` },
          { mediaType: 'gif', url: `https://hub.test/${pad}.gif` },
          { mediaType: 'video', url: `https://hub.test/${pad}.mp4` },
          { mediaType: 'live-grant', url: 'https://hub.test/g' },
        ],
        actions: [{ id: 'open', label: 'Open', url: 'https://hub.test/open' }],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened.att).toEqual([
      `IMAGE:https://hub.test/${pad}.jpg`,
      `GIF:https://hub.test/${pad}.gif`,
      'LIVE_GRANT:https://hub.test/g',
    ])
    expect(opened.act).toHaveLength(1)
    expect(built.trimmed).toBe(true)
  })

  it('carries audio as AUDIO:<url> after the video and cuts it first, naming the cut (planning#1172)', async () => {
    const pad = 'p'.repeat(600)
    const all = notification({
      attachments: [
        { mediaType: 'image', url: `https://hub.test/${pad}.jpg` },
        { mediaType: 'gif', url: `https://hub.test/${pad}.gif` },
        { mediaType: 'video', url: `https://hub.test/${pad}.mp4` },
        { mediaType: 'audio', url: `https://hub.test/${pad}.m4a` },
        { mediaType: 'live-grant', url: 'https://hub.test/g' },
      ],
    })
    const small = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'video', url: 'https://hub.test/a.mp4' },
          { mediaType: 'audio', url: 'https://hub.test/a.m4a' },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(openEnvelope(small.payload.e, key.privateKey).att).toEqual([
      'VIDEO:https://hub.test/a.mp4',
      'AUDIO:https://hub.test/a.m4a',
    ])
    expect(small.cutMedia).toEqual([])
    const built = await buildRelayPush({
      notification: all,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const opened = openEnvelope(built.payload.e, key.privateKey).att
    const att = Array.isArray(opened)
      ? opened.filter((item): item is string => typeof item === 'string')
      : []
    expect(att.some((item) => item.startsWith('AUDIO:'))).toBe(false)
    expect(att[0]).toMatch(/^IMAGE:/)
    expect(att.at(-1)).toBe('LIVE_GRANT:https://hub.test/g')
    expect(built.cutMedia[0]).toBe('AUDIO')
  })

  it('under payload pressure drops the images but keeps the live entry', async () => {
    const grant = 'https://hub.test/addon/x/nc-action/live-1?exp=1&sig=a'
    const built = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'image', url: `https://hub.test/${'i'.repeat(2400)}.jpg` },
          { mediaType: 'live-grant', url: grant },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(built.trimmed).toBe(true)
    expect(openEnvelope(built.payload.e, key.privateKey).att).toEqual([`LIVE_GRANT:${grant}`])
  })

  it('keeps the buttons signed links: navigate opens, background posts, unlock asks for the phone unlock', async () => {
    const built = await buildRelayPush({
      notification: notification({
        clickUrl: 'https://hub.test/open/1',
        attachments: [{ mediaType: 'image', url: 'https://hub.test/snap.jpg' }],
        actions: [
          { id: 'a', label: 'Open', url: 'https://hub.test/a?t=sig' },
          {
            id: 'b',
            label: 'Silence',
            url: 'https://hub.test/b?t=sig',
            mode: 'background',
            destructive: true,
          },
          {
            id: 'c',
            label: 'Disarm',
            url: 'https://hub.test/confirm',
            unlock: { url: 'https://hub.test/run?t=sig' },
          },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    expect(plain).toEqual({
      exp: built.expiration,
      bdy: 'Movimento 🚪',
      att: ['IMAGE:https://hub.test/snap.jpg'],
      tap: { type: 'NAVIGATE', value: 'https://hub.test/open/1' },
      act: [
        { type: 'NAVIGATE', value: 'https://hub.test/a?t=sig', title: 'Open', destructive: false },
        {
          type: 'BACKGROUND_CALL',
          value: 'POST::https://hub.test/b?t=sig',
          title: 'Silence',
          destructive: true,
        },
        {
          type: 'BACKGROUND_CALL',
          value: 'POST::https://hub.test/run?t=sig',
          title: 'Disarm',
          destructive: false,
          authenticationRequired: true,
        },
      ],
    })
  })

  it('trims optional fields until it fits, and says it trimmed', async () => {
    const attachments = Array.from({ length: 40 }, (_, i) => ({
      mediaType: 'image' as const,
      url: `https://hub.test/media/${i}/${'x'.repeat(60)}.jpg`,
    }))
    const built = await buildRelayPush({
      notification: notification({ attachments }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(built.trimmed).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(built.payload))).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
    const att = openEnvelope(built.payload.e, key.privateKey).att
    expect(Array.isArray(att)).toBe(true)
    expect(Array.isArray(att) && att.length > 0 && att.length < 40).toBe(true)
    expect(Array.isArray(att) && att[0]).toBe(`IMAGE:${attachments[0]?.url}`)
    expect(openEnvelope(built.payload.e, key.privateKey).bdy).toBe('Movimento 🚪')
  })

  it('cuts a long body rather than send plaintext or exceed the budget', async () => {
    const built = await buildRelayPush({
      notification: notification({ body: 'b'.repeat(20_000) }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(relayProblems({ ...built.payload })).toEqual([])
    expect(String(openEnvelope(built.payload.e, key.privateKey).bdy).length).toBeLessThanOrEqual(
      600,
    )
  })

  it('refuses what cannot fit even when trimmed, never sending part of it in the clear', async () => {
    await expect(
      buildRelayPush({
        notification: notification({ title: 't'.repeat(20_000) }),
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp-test',
        threadId: 'device-7',
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError)
  })

  it('never falls back to plaintext for a bad key', async () => {
    await expect(
      buildRelayPush({
        notification: notification(),
        publicKeyJwk: '{"kty":"oct"}',
        keyFingerprint: 'fp-test',
        threadId: 'd',
      }),
    ).rejects.toBeInstanceOf(EnvelopeKeyError)
  })
})

describe('bucket identity in the sealed payload (planning#1042)', () => {
  const key = phoneKey()
  const bucket = { id: 'b-1', name: 'Family', glyph: 'home', color: '#112233' } as const

  it('seals bid, bn, bi and bc, and takes the thread id from the bucket, not the tag', async () => {
    const built = await buildRelayPush({
      notification: notification({ title: 'Hi', tag: 'some-tag' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      bucket,
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    expect(plain).toMatchObject({ bid: 'b-1', bn: 'Family', bi: 'glyph:home', bc: '#112233' })
    expect(built.payload.aps['thread-id']).toBe('b-1')
    expect(JSON.stringify(built.payload.aps)).not.toContain('Family')
  })

  it('seals the group name as the subtitle, and the shrink drops it with the look', async () => {
    const withSub = { ...bucket, subtitle: 'Family' }
    const built = await buildRelayPush({
      notification: notification({ title: 'Hi' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      bucket: withSub,
    })
    expect(openEnvelope(built.payload.e, key.privateKey)).toMatchObject({ sub: 'Family' })
    const steps = shrinkingPlaintexts(notification({ body: 'x'.repeat(900) }), withSub)
    expect(steps[steps.length - 1]).not.toHaveProperty('sub')
    expect(steps[0]).toMatchObject({ sub: 'Family' })
    const plain = await buildRelayPush({
      notification: notification(),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      bucket,
    })
    expect(openEnvelope(plain.payload.e, key.privateKey)).not.toHaveProperty('sub')
  })

  it('a push with no bucket carries none of the four keys', async () => {
    const built = await buildRelayPush({
      notification: notification(),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    for (const k of ['bid', 'bn', 'bi', 'bc']) expect(plain).not.toHaveProperty(k)
  })

  it('the shrink keeps the bucket identity until its last step, which keeps only bid', () => {
    const steps = shrinkingPlaintexts(
      notification({ body: 'x'.repeat(900), clickUrl: 'https://hub.example.com/x' }),
      bucket,
    )
    const last = steps[steps.length - 1]
    expect(last).toMatchObject({ bid: 'b-1' })
    for (const k of ['bn', 'bi', 'bc']) expect(last).not.toHaveProperty(k)
    for (const earlier of steps.slice(0, -1)) {
      expect(earlier).toMatchObject({ bid: 'b-1', bn: 'Family', bi: 'glyph:home', bc: '#112233' })
    }
  })
})
