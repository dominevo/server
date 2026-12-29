import { describe, expect, it } from 'vitest'
import { EnvelopeKeyError } from '../push/envelope-encryptor.js'
import {
  type CanonicalNotification,
  NEUTRAL_ALERT_BODY,
  NEUTRAL_ALERT_TITLE,
  PayloadTooLargeError,
  RELAY_PAYLOAD_BUDGET_BYTES,
  buildRelayPush,
  shrinkingPlaintexts,
  shrinkingSteps,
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
  if (typeof alert !== 'object' || alert === null || Object.keys(alert).join() !== 'title,body') {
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
      alert: { title: NEUTRAL_ALERT_TITLE, body: NEUTRAL_ALERT_BODY },
      'mutable-content': 1,
      'thread-id': 'gate',
      'interruption-level': 'active',
      sound: 'ping.caf',
    })
    expect(JSON.stringify(built.payload)).not.toContain('Cancello')
    expect(JSON.stringify(built.payload)).not.toContain('Movimento')
    expect(openEnvelope(built.payload.e, key.privateKey)).toEqual({
      exp: built.expiration,
      sentAt: expect.any(Number),
      ttl: 900,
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

  it('names a hub artifact as IMAGE:artifact:<id>, with no URL on the wire (planning#1404)', async () => {
    const id = `art_${'B'.repeat(22)}`
    const built = await buildRelayPush({
      notification: notification({
        attachments: [{ mediaType: 'image', artifactId: id, sizeBytes: 321 }],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened.att).toEqual([`IMAGE:artifact:${id}`])
    expect(JSON.stringify(opened)).not.toContain('http')
  })

  it('carries the live reference as LIVE_GRANT:live/<camera>/<delivery>, unchanged', async () => {
    const built = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'image', url: 'media/d1/still' },
          { mediaType: 'live-grant', url: 'live/12/d1' },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(openEnvelope(built.payload.e, key.privateKey).att).toEqual([
      'IMAGE:media/d1/still',
      'LIVE_GRANT:live/12/d1',
    ])
  })

  it('carries the linked-devices reference as CONTROLS_GRANT:controls/<camera>/<delivery>, takes no media slot, and is absent when the rule switched it off (planning#1336)', async () => {
    const send = async (attachments: CanonicalNotification['attachments']) => {
      const built = await buildRelayPush({
        notification: notification({ attachments }),
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp-test',
        threadId: 'device-7',
      })
      return openEnvelope(built.payload.e, key.privateKey)
    }
    const on = await send([
      { mediaType: 'image', url: 'media/d1/still', sizeBytes: 10 },
      { mediaType: 'live-grant', url: 'live/12/d1' },
      { mediaType: 'controls-grant', url: 'controls/12/d1' },
    ])
    expect(on.att).toEqual([
      'IMAGE:media/d1/still',
      'LIVE_GRANT:live/12/d1',
      'CONTROLS_GRANT:controls/12/d1',
    ])
    // Not a media: the hand-over list names only the still.
    expect(on.media).toEqual([{ t: 'IMAGE', bytes: 10 }])
    const off = await send([
      { mediaType: 'image', url: 'media/d1/still', sizeBytes: 10 },
      { mediaType: 'live-grant', url: 'live/12/d1' },
    ])
    expect(off.att).toEqual(['IMAGE:media/d1/still', 'LIVE_GRANT:live/12/d1'])
  })

  it('keeps the controls reference through the media drops, like the live one', async () => {
    const pad = 'p'.repeat(680)
    const built = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'image', url: `https://hub.test/${pad}.jpg` },
          { mediaType: 'gif', url: `https://hub.test/${pad}.gif` },
          { mediaType: 'video', url: `https://hub.test/${pad}.mp4` },
          { mediaType: 'controls-grant', url: 'controls/12/d1' },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened.att).toEqual(expect.arrayContaining(['CONTROLS_GRANT:controls/12/d1']))
    // Two of the three padded media fit; the third was dropped, the reference never is.
    expect(opened.att).toHaveLength(3)
    expect(built.trimmed).toBe(true)
  })

  it('keeps a versioned controls reference (controls/<dlv>#<v>) through the media drops, and drops it only with the live ones', async () => {
    const pad = 'p'.repeat(680)
    const versioned = 'controls/dlv_abc#abcdefghijk'
    const built = await buildRelayPush({
      notification: notification({
        attachments: [
          { mediaType: 'image', url: `https://hub.test/${pad}.jpg` },
          { mediaType: 'gif', url: `https://hub.test/${pad}.gif` },
          { mediaType: 'video', url: `https://hub.test/${pad}.mp4` },
          { mediaType: 'controls-grant', url: versioned },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened.att).toEqual(expect.arrayContaining([`CONTROLS_GRANT:${versioned}`]))
    expect(built.trimmed).toBe(true)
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
    // The media list (kind + size per media) rides in every step, so each url gets a little less room.
    const pad = 'p'.repeat(680)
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

  it('carries every rule button as its code and icon, never as a link (planning#1285)', async () => {
    const built = await buildRelayPush({
      notification: notification({
        clickUrl: 'https://hub.test/open/1',
        attachments: [{ mediaType: 'image', url: 'media/d1/still' }],
        actions: [
          { id: 'a', label: 'Open', url: 'https://hub.test/a/grant-a?exp=1&sig=s', icon: 'view' },
          {
            id: 'b',
            label: 'Silence',
            url: 'https://hub.test/b/grant-b?exp=1&sig=s',
            mode: 'background',
            destructive: true,
          },
          {
            id: 'c',
            label: 'Disarm',
            url: 'https://hub.test/confirm/grant-c?exp=1&sig=s',
            unlock: { url: 'https://hub.test/run/grant-d?exp=1&sig=s' },
          },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    expect(plain.act).toEqual([
      { t: 'RULE', c: 'grant-a', title: 'Open', icon: 'view' },
      { t: 'RULE', c: 'grant-b', title: 'Silence', destructive: true },
      { t: 'RULE', c: 'grant-d', title: 'Disarm', authenticationRequired: true },
    ])
    expect(JSON.stringify(plain.act)).not.toMatch(/sig=|exp=|https?:/)
  })

  it('the visible alert always has a non-empty title and body, and the body reveals nothing', async () => {
    const built = await buildRelayPush({
      notification: notification({ title: 'Cancello', body: 'Mario at the gate' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    const alert = built.payload.aps.alert
    expect(alert).toEqual({ title: NEUTRAL_ALERT_TITLE, body: NEUTRAL_ALERT_BODY })
    expect(NEUTRAL_ALERT_BODY.length).toBeGreaterThan(0)
    const localized = await buildRelayPush({
      notification: notification(),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
      alertBody: 'Nuova notifica',
    })
    expect(localized.payload.aps.alert).toEqual({
      title: NEUTRAL_ALERT_TITLE,
      body: 'Nuova notifica',
    })
  })

  it('the largest payload still fits the budget with the alert body', async () => {
    const attachments = Array.from({ length: 40 }, (_, i) => ({
      mediaType: 'image' as const,
      url: `https://hub.test/media/${i}/${'x'.repeat(60)}.jpg`,
    }))
    const built = await buildRelayPush({
      notification: notification({ title: 't'.repeat(200), body: 'b'.repeat(20_000), attachments }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
      alertBody: 'x'.repeat(120),
    })
    expect(Buffer.byteLength(JSON.stringify(built.payload), 'utf8')).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
    expect(built.payload.aps.alert).toMatchObject({ body: 'x'.repeat(120) })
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

  it.each([
    'review',
    'reviewCount',
  ] as const)('an oversized push keeps %s until the very last step (planning#1499, planning#1650)', async (field) => {
    const attachments = Array.from({ length: 40 }, (_, i) => ({
      mediaType: 'image' as const,
      url: `https://hub.test/media/${i}/${'x'.repeat(60)}.jpg`,
    }))
    const full = notification({
      title: 'Cancello',
      body: 'b'.repeat(20_000),
      attachments,
      [field]: 'review/dlv_abc',
      actions: [{ id: 'v', label: 'Open gate', url: 'https://hub.test/a/code1' }],
    })
    const steps = shrinkingSteps(full)
    expect(steps.length).toBeGreaterThan(3)
    const last = steps[steps.length - 1]
    for (const entry of steps.slice(0, -1)) expect(entry.plain[field]).toBe('review/dlv_abc')
    expect(last?.plain[field]).toBeUndefined()
    expect(last?.dropped).toContain('review exchange')
    const other = field === 'review' ? 'reviewCount' : 'review'
    for (const entry of steps) expect(entry.plain).not.toHaveProperty(other)
    expect(steps[0]?.plain.act).toEqual([expect.objectContaining({ c: 'code1' })])
    const built = await buildRelayPush({
      notification: full,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(Buffer.byteLength(JSON.stringify(built.payload), 'utf8')).toBeLessThanOrEqual(
      RELAY_PAYLOAD_BUDGET_BYTES,
    )
    expect(openEnvelope(built.payload.e, key.privateKey)[field]).toBe('review/dlv_abc')
  })

  it('what it opens on is sealed in the push, kept until the last step, and absent when unsaid (planning#1715)', async () => {
    const said = notification({ title: 'Gate', body: 'b'.repeat(20_000), opensOn: 'clip' })
    const steps = shrinkingSteps(said)
    for (const entry of steps.slice(0, -1)) expect(entry.plain.opensOn).toBe('clip')
    expect(steps.at(-1)?.plain).not.toHaveProperty('opensOn')
    expect(steps.at(-1)?.dropped).toContain('what it opens on')
    const built = await buildRelayPush({
      notification: said,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(JSON.stringify(built.payload)).not.toContain('opensOn')
    expect(openEnvelope(built.payload.e, key.privateKey).opensOn).toBe('clip')
    for (const entry of shrinkingSteps(notification({ body: 'b' })))
      expect(entry.plain).not.toHaveProperty('opensOn')
  })

  it('the content exchange is sealed in the push and kept until the very last shrink step (planning#1502)', async () => {
    const small = await buildRelayPush({
      notification: notification({ title: 'Reminder', body: 'Soon', content: 'content/dlv_abc' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp-test',
      threadId: 'device-7',
    })
    expect(JSON.stringify(small.payload)).not.toContain('content/dlv_abc')
    expect(openEnvelope(small.payload.e, key.privateKey).content).toBe('content/dlv_abc')
    const steps = shrinkingSteps(
      notification({ title: 'Reminder', body: 'b'.repeat(20_000), content: 'content/dlv_abc' }),
    )
    const last = steps[steps.length - 1]
    for (const entry of steps.slice(0, -1)) expect(entry.plain.content).toBe('content/dlv_abc')
    expect(last?.plain.content).toBeUndefined()
    expect(shrinkingSteps(notification({ body: 'x' }))[0]?.plain.content).toBeUndefined()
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

describe('face identity in the sealed payload (planning#1042)', () => {
  const key = phoneKey()
  const face = {
    id: 'b-1',
    name: 'Family',
    glyph: 'home',
    color: '#112233',
  } as const

  it('seals bid, bn, bi and bc, and takes the thread id from the face, not the tag', async () => {
    const built = await buildRelayPush({
      notification: notification({ title: 'Hi', tag: 'some-tag' }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      face,
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    expect(plain).toMatchObject({ bid: 'b-1', bn: 'Family', bi: 'glyph:home', bc: '#112233' })
    expect(built.payload.aps['thread-id']).toBe('b-1')
    expect(JSON.stringify(built.payload.aps)).not.toContain('Family')
  })

  it('an image face says bi = artifact:<id> and never an asset reference', async () => {
    const built = await buildRelayPush({
      notification: notification(),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      face: { ...face, image: { artifactId: 'art_AAAAAAAAAAAAAAAAAAAAAA' } },
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    expect(plain).toMatchObject({ bi: 'artifact:art_AAAAAAAAAAAAAAAAAAAAAA' })
    expect(JSON.stringify(plain)).not.toContain('asset:')
  })

  it('a push with no face carries none of the four keys', async () => {
    const built = await buildRelayPush({
      notification: notification(),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
    })
    const plain = openEnvelope(built.payload.e, key.privateKey)
    for (const k of ['bid', 'bn', 'bi', 'bc']) expect(plain).not.toHaveProperty(k)
  })

  it('the shrink keeps the face identity until its last step, which keeps only bid', () => {
    const steps = shrinkingPlaintexts(
      notification({
        body: 'x'.repeat(900),
        clickUrl: 'https://hub.example.com/x',
      }),
      face,
    )
    const last = steps[steps.length - 1]
    expect(last).toMatchObject({ bid: 'b-1' })
    for (const k of ['bn', 'bi', 'bc']) expect(last).not.toHaveProperty(k)
    // The face look goes at its own step, before the push meta and the media list.
    expect(steps.slice(-3, -2)[0]).not.toHaveProperty('bn')
    for (const earlier of steps.slice(0, -3)) {
      expect(earlier).toMatchObject({ bid: 'b-1', bn: 'Family', bi: 'glyph:home', bc: '#112233' })
    }
  })
})

describe('media hand-over list and push meta (planning#1282 P4)', () => {
  const key = phoneKey()
  const media = notification({
    category: 'detections',
    deviceId: 12,
    attachments: [
      { mediaType: 'image', url: 'media/d1/still', sizeBytes: 4096 },
      { mediaType: 'video', url: 'media/d1/clip' },
      { mediaType: 'live-grant', url: 'live/12/d1' },
    ],
  })

  it('lists each media with its size, null when unknown (never 0), and no live entry', async () => {
    const built = await buildRelayPush({
      notification: media,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      nowMs: 1_800_000_000_000,
      asleep: true,
    })
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened.media).toEqual([
      { t: 'IMAGE', bytes: 4096 },
      { t: 'VIDEO', bytes: null },
    ])
    expect(opened).toMatchObject({
      sentAt: 1_800_000_000_000,
      ttl: 900,
      kind: 'detections',
      asleep: true,
    })
  })

  it('leaves asleep and kind out when unknown, never false or empty', async () => {
    const built = await buildRelayPush({
      notification: notification({ attachments: [{ mediaType: 'gif', url: 'media/d/gif' }] }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
    })
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened).not.toHaveProperty('asleep')
    expect(opened).not.toHaveProperty('kind')
  })

  it('carries the numeric id of the device a notification is about, and nothing for one that names no device', async () => {
    const about = await buildRelayPush({
      notification: { ...media, deviceId: 12 },
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
    })
    expect(openEnvelope(about.payload.e, key.privateKey).deviceId).toBe(12)
    for (const deviceId of [undefined, 0, -3, 1.5]) {
      const built = await buildRelayPush({
        notification: { ...media, deviceId },
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp',
        threadId: 'device-7',
      })
      expect(openEnvelope(built.payload.e, key.privateKey)).not.toHaveProperty('deviceId')
    }
  })

  it('keeps the media list through every trim, giving up the push meta before it and it last', () => {
    const steps = shrinkingPlaintexts(
      { ...media, body: 'x'.repeat(900) },
      undefined,
      1_800_000_900,
      undefined,
      undefined,
      { sentAt: 1, ttl: 900, kind: 'detection', asleep: false },
    )
    const names = steps.map((plain) => ({
      media: 'media' in plain,
      meta: 'sentAt' in plain,
      att: 'att' in plain,
    }))
    // Every step but the last keeps the media list; the last two have given up the meta, the very last the list.
    expect(names.slice(0, -1).every((step) => step.media)).toBe(true)
    expect(names.at(-1)?.media).toBe(false)
    expect(names.at(-2)).toEqual({ media: true, meta: false, att: false })
    // The attachments went long before the list did.
    expect(names.some((step) => !step.att && step.media && step.meta)).toBe(true)
  })

  it('a push too big for its attachments still carries the media list', async () => {
    const pad = 'p'.repeat(900)
    const built = await buildRelayPush({
      notification: notification({
        body: 'b'.repeat(2000),
        attachments: [
          { mediaType: 'image', url: `https://hub.test/${pad}.jpg`, sizeBytes: 10 },
          { mediaType: 'video', url: `https://hub.test/${pad}.mp4`, sizeBytes: 20 },
        ],
      }),
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
    })
    expect(built.trimmed).toBe(true)
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened).not.toHaveProperty('att')
    expect(opened.media).toEqual([
      { t: 'IMAGE', bytes: 10 },
      { t: 'VIDEO', bytes: 20 },
    ])
  })
})

describe('the open target in the sealed payload (planning#1441)', () => {
  const key = phoneKey()
  const open = { app: 'viewer', target: 'camera:42@1700000000000', icon: 'camera' } as const
  const send = (n: CanonicalNotification) =>
    buildRelayPush({
      notification: n,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
    })

  it('seals open at the top level beside an unchanged tap', async () => {
    const built = await send(
      notification({ clickUrl: 'https://viewer.example.test/camera/42?at=1', open }),
    )
    const opened = openEnvelope(built.payload.e, key.privateKey)
    expect(opened.open).toEqual(open)
    expect(opened.tap).toEqual({
      type: 'NAVIGATE',
      value: 'https://viewer.example.test/camera/42?at=1',
    })
  })

  it('carries a url open as {url, icon} and leaves the key out when the notification has none', async () => {
    const withUrl = await send(
      notification({ open: { url: 'https://example.test/x', icon: 'external-link' } }),
    )
    expect(openEnvelope(withUrl.payload.e, key.privateKey).open).toEqual({
      url: 'https://example.test/x',
      icon: 'external-link',
    })
    const without = await send(notification())
    expect(openEnvelope(without.payload.e, key.privateKey)).not.toHaveProperty('open')
  })

  it('gives open up first: the same push minus open, nothing visible lost', async () => {
    const typed = { hub: 'https://hub.example.test', k: 'key-1' }
    const base = (clickUrl: string, withOpen: boolean): CanonicalNotification =>
      notification({
        body: 'b'.repeat(900),
        clickUrl,
        attachments: [{ mediaType: 'image', url: 'https://hub.test/snap.jpg' }],
        actions: [
          { id: 'a', label: 'One', url: 'https://hub.test/a/grant-a?exp=1&sig=s' },
          { id: 'b', label: 'Two', url: 'https://hub.test/b/grant-b?exp=1&sig=s' },
          {
            id: 's',
            label: 'Snooze',
            url: 'https://hub.test/s/grant-s',
            typed: { t: 'SNOOZE', v: 30 },
          },
        ],
        ...(withOpen ? { open } : {}),
      })
    const build = (n: CanonicalNotification) =>
      buildRelayPush({
        notification: n,
        publicKeyJwk: key.jwk,
        keyFingerprint: 'fp',
        threadId: 'device-7',
        typed,
      })
    // The longest tap url that still fits whole without open.
    let low = 1
    let high = 3000
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      const fits = !(await build(base(`https://hub.example.test/${'p'.repeat(mid)}`, false)))
        .trimmed
      if (fits) low = mid
      else high = mid
    }
    const url = `https://hub.example.test/${'p'.repeat(low)}`
    const without = await build(base(url, false))
    const withOpen = await build(base(url, true))
    expect(without.trimmed).toBe(false)
    expect(withOpen.trimmed).toBe(false)
    expect(withOpen.step.name).toBe('no-open')
    expect(withOpen.cutMedia).toEqual([])
    expect(withOpen.fallback).toEqual({ parked: false, reason: 'not-trimmed' })
    const sealed = openEnvelope(withOpen.payload.e, key.privateKey)
    expect(sealed).not.toHaveProperty('open')
    expect(sealed).not.toHaveProperty('more')
    const { sentAt: _a, ...sealedRest } = sealed
    const { sentAt: _b, ...plainRest } = openEnvelope(without.payload.e, key.privateKey)
    expect(sealedRest).toEqual(plainRest)
  })

  it('orders the steps full, no-open, then the media cuts; only the full step carries open', () => {
    const steps = shrinkingSteps(
      notification({
        clickUrl: 'https://example.test/t',
        open,
        attachments: [
          { mediaType: 'image', url: 'https://hub.test/a.jpg' },
          { mediaType: 'video', url: 'https://hub.test/b.mp4' },
        ],
      }),
    )
    expect(steps.slice(0, 4).map((entry) => entry.name)).toEqual([
      'full',
      'no-open',
      'media-kept-1',
      'media-kept-0',
    ])
    expect(steps.filter((entry) => 'open' in entry.plain).map((entry) => entry.name)).toEqual([
      'full',
    ])
  })
})

describe('the alarm marker on a RULE entry (planning#1550)', () => {
  const key = phoneKey()
  const device = 'Hall window '.repeat(5).trim()
  const alarmed = (body: string, marked: 'none' | 'unnamed' | 'full'): CanonicalNotification =>
    notification({
      body,
      attachments: [
        { mediaType: 'image', url: 'https://hub.test/1.jpg' },
        { mediaType: 'gif', url: 'https://hub.test/2.gif' },
      ],
      actions: [
        {
          id: 'd',
          label: 'Disarm',
          url: 'https://hub.test/a/one',
          icon: 'disarm',
          ...(marked === 'none' ? {} : { alarm: { do: 'disarm' as const } }),
        },
        {
          id: 'b',
          label: 'Bypass until disarm',
          url: 'https://hub.test/a/two',
          ...(marked === 'none'
            ? {}
            : {
                alarm: {
                  do: 'bypass-input' as const,
                  ...(marked === 'full' ? { device } : {}),
                },
              }),
        },
      ],
    })
  const send = (n: CanonicalNotification) =>
    buildRelayPush({
      notification: n,
      publicKeyJwk: key.jwk,
      keyFingerprint: 'fp',
      threadId: 'device-7',
      nowMs: 1_800_000_000_000,
    })
  /** The longest body with which this notification still goes out whole. */
  async function longestWhole(marked: 'none' | 'unnamed' | 'full'): Promise<string> {
    let low = 1
    let high = 4_000
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      if ((await send(alarmed('b'.repeat(mid), marked))).step.name === 'full') low = mid
      else high = mid
    }
    return 'b'.repeat(low)
  }

  it('is carried as it is, and a button without one is as before', async () => {
    const act = openEnvelope((await send(alarmed('x', 'full'))).payload.e, key.privateKey).act
    expect(act).toMatchObject([
      { t: 'RULE', c: 'one', alarm: { do: 'disarm' } },
      { t: 'RULE', c: 'two', alarm: { do: 'bypass-input', device } },
    ])
    const plain = openEnvelope((await send(alarmed('x', 'none'))).payload.e, key.privateKey).act
    expect(JSON.stringify(plain)).not.toContain('alarm')
  })

  it('an oversized push gives up the name, then the marker, and keeps every media and button', async () => {
    const plain = alarmed(await longestWhole('none'), 'full')
    const unnamed = alarmed(await longestWhole('unnamed'), 'full')
    const att = ['IMAGE:https://hub.test/1.jpg', 'GIF:https://hub.test/2.gif']
    const nameless = await send(unnamed)
    expect(nameless.step.name).toBe('no-alarm-device')
    expect(openEnvelope(nameless.payload.e, key.privateKey)).toMatchObject({
      att,
      act: [{ alarm: { do: 'disarm' } }, { c: 'two', alarm: { do: 'bypass-input' } }],
    })
    const bare = await send(plain)
    expect(bare.step.name).toBe('no-alarm-marker')
    const opened = openEnvelope(bare.payload.e, key.privateKey)
    // The same push as if the marker had never existed: media, buttons, titles and icons.
    const never = await send(alarmed(await longestWhole('none'), 'none'))
    expect(opened).toEqual(openEnvelope(never.payload.e, key.privateKey))
    expect(opened).toMatchObject({ att, act: [{ c: 'one', icon: 'disarm' }, { c: 'two' }] })
    for (const built of [nameless, bare]) {
      expect(built).toMatchObject({ trimmed: false, cutMedia: [] })
    }
  })

  it('gives up the other modes before a picture or any button that was there before them', async () => {
    const base = alarmed('', 'full')
    const [disarm, exclude] = base.actions ?? []
    if (disarm === undefined || exclude === undefined) throw new Error('two buttons expected')
    const rule = { id: 'r', label: 'Open the gate', url: 'https://hub.test/a/rule' }
    const modes = (['away', 'night'] as const).map((mode) => ({
      id: mode,
      label: `Arm ${mode}`,
      url: `https://hub.test/a/${mode}`,
      alarm: { do: 'arm' as const, mode },
    }))
    const steps = shrinkingSteps({ ...base, actions: [rule, disarm, exclude, ...modes] })
    const names = steps.map((entry) => entry.name)
    expect(names.indexOf('no-mode-change')).toBe(names.indexOf('no-alarm-marker') + 1)
    expect(names.indexOf('no-mode-change')).toBeLessThan(names.indexOf('media-kept-1'))
    // From there on the push shrinks as it did before the modes existed.
    const without = shrinkingSteps({ ...base, actions: [rule, disarm, exclude] })
    expect(steps.slice(names.indexOf('no-mode-change')).map((entry) => entry.plain)).toEqual(
      without.slice(names.indexOf('no-alarm-marker')).map((entry) => entry.plain),
    )
    // On a disarmed alarm the modes are what the notification is for: they are no extra.
    const free = shrinkingSteps({ ...base, actions: modes })
    expect(free.map((entry) => entry.name)).not.toContain('no-mode-change')
    expect(free.find((entry) => entry.name === 'no-attachments')?.plain.act).toHaveLength(2)
    // No picture counts as cut by that step.
    for (let size = 1_200; size < 2_600; size += 20) {
      const built = await send({
        ...base,
        body: 'b'.repeat(size),
        actions: [rule, disarm, exclude, ...modes],
      })
      if (built.step.name !== 'no-mode-change') continue
      expect(built).toMatchObject({ trimmed: true, cutMedia: [] })
      return
    }
    throw new Error('no size reached the step')
  })

  it('Disarm is the last button to go: a rule button, a snooze and Delete go before it', () => {
    const base = alarmed('', 'full')
    const [disarm, exclude] = base.actions ?? []
    if (disarm === undefined || exclude === undefined) throw new Error('two buttons expected')
    const rule = { id: 'r', label: 'Open the gate', url: 'https://hub.test/a/rule' }
    const snooze = {
      id: 's',
      label: 'Snooze',
      url: 'https://hub.test/a/snooze',
      typed: { t: 'SNOOZE' as const, v: 30 },
    }
    const typed = { hub: 'https://hub.example.test', k: 'key-1' }
    const buttonsLeft = (access: typeof typed | undefined): (readonly string[])[] =>
      shrinkingSteps(
        { ...base, actions: [snooze, rule, disarm, exclude] },
        undefined,
        undefined,
        undefined,
        access,
      )
        .map((entry) => (entry.plain.act ?? []).map((a) => (a.t === 'RULE' ? a.c : a.t)))
        .filter((left, index, all) => left.join() !== all[index - 1]?.join())
    expect(buttonsLeft(typed)).toEqual([
      ['SNOOZE', 'rule', 'one', 'two', 'DELETE'],
      ['one', 'DELETE'],
      ['one'],
      [],
    ])
    expect(buttonsLeft(undefined)).toEqual([['snooze', 'rule', 'one', 'two'], ['one'], []])
  })

  it('past the marker the push shrinks exactly as before', () => {
    const body = 'b'.repeat(9_000)
    const names = (marked: 'none' | 'full'): string[] =>
      shrinkingSteps(alarmed(body, marked)).map((entry) => entry.name)
    const before = names('none')
    expect(names('full')).toEqual([
      'full',
      'no-alarm-device',
      'no-alarm-marker',
      ...before.slice(1),
    ])
    // The marker says which button is Disarm, so the step that keeps one button names it.
    const tail = shrinkingSteps(alarmed(body, 'full')).slice(3)
    const plain = shrinkingSteps(alarmed(body, 'none')).slice(1)
    expect(tail).toEqual(
      plain.map((entry) => ({
        ...entry,
        dropped: entry.dropped.map((what) =>
          what === 'rule buttons after the first' ? 'rule buttons but Disarm' : what,
        ),
      })),
    )
  })
})
