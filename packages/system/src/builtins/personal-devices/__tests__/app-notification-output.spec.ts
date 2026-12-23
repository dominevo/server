/**
 * The `dominevo-app` `notification-output` provider (planning#971): a rule's notification
 * reaches the phone push of the target's device. Disarm: send the raw notification instead of
 * the prepared one and the live-attachment row fails.
 */
import type { Notification } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildAppNotificationOutput } from '../notify/app-notification-output.js'
import { appTargetId, DOMINEVO_APP_KIND } from '../notify/app-target-kind.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import type { PushFace } from '../push/push-payload.js'
import { spyLogger } from './push-test-support.js'

const NOTIFICATION: Notification = {
  title: 'Front door',
  body: 'A person',
  format: 'text',
  priority: 3,
  attachments: [
    { mediaType: 'image', url: 'https://hub.example.com/img.jpg' },
    { mediaType: 'gif', url: 'https://hub.example.com/clip.gif' },
    { mediaType: 'video', url: 'https://hub.example.com/clip.mp4' },
    { mediaType: 'live', url: 'https://hub.example.com/live' },
  ],
}

const STILL_ARTIFACT = 'art_aaaaaaaaaaaaaaaaaaaaaa'
const GIF_ARTIFACT = 'art_bbbbbbbbbbbbbbbbbbbbbb'

function setup(result: PushSendResult = { status: 'sent', trimmed: false }) {
  const logger = spyLogger()
  const send = vi.fn(
    async (_deviceId: number, _n: Notification, _face?: PushFace): Promise<PushSendResult> =>
      result,
  )
  const provider = buildAppNotificationOutput({
    addonId: 'provider-personal-devices',
    logger,
    send,
  })
  return { provider, send, logger }
}

describe('dominevo-app notification output', () => {
  it('declares one kind whose attachments are the still, the gif, the clip, the audio the live grant and the controls grant', async () => {
    const { provider } = setup()
    const kinds = await provider.listTargetKinds({})
    expect(kinds).toHaveLength(1)
    expect(kinds[0]).toMatchObject({
      kind: DOMINEVO_APP_KIND,
      addonId: 'provider-personal-devices',
      caps: {
        attachments: {
          mediaTypes: ['image', 'gif', 'video', 'audio', 'live-grant', 'controls-grant'],
          mode: 'url',
          max: 8,
        },
      },
    })
  })

  it('sends the prepared notification to the device of the target: still, gif and clip kept, the unsupported live page dropped', async () => {
    const { provider, send } = setup()
    const out = await provider.send({
      targetId: appTargetId(31),
      notification: NOTIFICATION,
    })
    expect(out.success).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
    const [deviceId, sent] = send.mock.calls[0] ?? []
    expect(deviceId).toBe(31)
    expect(sent?.attachments?.map((a) => a.mediaType)).toEqual(['image', 'gif', 'video'])
    expect(sent?.title).toBe('Front door')
  })

  it('keeps a stored media by artifact id: the still and gif with no url reach the push with their id and size (planning#1404)', async () => {
    const { provider, send } = setup()
    const stored: Notification = {
      ...NOTIFICATION,
      attachments: [
        { mediaType: 'image', artifactId: STILL_ARTIFACT, sizeBytes: 48_213 },
        { mediaType: 'gif', artifactId: GIF_ARTIFACT, sizeBytes: 512_004 },
      ],
    }
    await provider.send({ targetId: appTargetId(31), notification: stored })
    const [, sent] = send.mock.calls[0] ?? []
    expect(sent?.attachments).toEqual([
      { mediaType: 'image', artifactId: STILL_ARTIFACT, sizeBytes: 48_213 },
      { mediaType: 'gif', artifactId: GIF_ARTIFACT, sizeBytes: 512_004 },
    ])
  })

  it.each<[PushSendResult, string]>([
    [{ status: 'no-registration' }, 'no-registration'],
    [{ status: 'push-lost', reason: 'gone' }, 'push-lost: gone'],
    [{ status: 'relay-disabled' }, 'relay-disabled'],
    [{ status: 'rate-limited', retryAfter: 5 }, 'rate-limited'],
    [{ status: 'refused', reason: 'bad' }, 'refused: bad'],
    [{ status: 'not-sendable', reason: 'key-invalid' }, 'not-sendable: key-invalid'],
    [{ status: 'failed', reason: 'boom' }, 'failed: boom'],
  ])('maps %j to a failure naming the status', async (result, error) => {
    const { provider } = setup(result)
    const out = await provider.send({
      targetId: appTargetId(31),
      notification: NOTIFICATION,
    })
    expect(out.success).toBe(false)
    expect(out.error).toBe(error)
  })

  it('a send that certainly never left says so, one that may have left does not', async () => {
    const left = setup({ status: 'failed', reason: 'boom' })
    expect(
      await left.provider.send({ targetId: appTargetId(31), notification: NOTIFICATION }),
    ).not.toHaveProperty('neverLeft')
    const never = setup({ status: 'failed', reason: 'boom', neverLeft: true })
    expect(
      await never.provider.send({ targetId: appTargetId(31), notification: NOTIFICATION }),
    ).toMatchObject({ success: false, error: 'failed: boom', neverLeft: true })
  })

  it('logs what the kind dropped, tagged with the device', async () => {
    const { provider, logger } = setup()
    await provider.send({
      targetId: appTargetId(31),
      notification: { ...NOTIFICATION, attachments: [{ mediaType: 'live', url: 'https://h/l' }] },
    })
    expect(logger.info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 31 } }),
    )
  })

  it('maps a sent push to success even when the payload was trimmed', async () => {
    const { provider } = setup({ status: 'sent', trimmed: true })
    const out = await provider.send({
      targetId: appTargetId(31),
      notification: NOTIFICATION,
    })
    expect(out.success).toBe(true)
  })

  it('an unknown target id is a failure, not a throw, and nothing is sent', async () => {
    const { provider, send } = setup()
    const out = await provider.send({
      targetId: 'notify-x',
      notification: NOTIFICATION,
    })
    expect(out).toMatchObject({ success: false })
    expect(send).not.toHaveBeenCalled()
  })

  it('testTarget sends the sample, or a canned one', async () => {
    const { provider, send } = setup()
    await provider.testTarget({ targetId: appTargetId(31) })
    expect(send.mock.calls[0]?.[0]).toBe(31)
    expect(send.mock.calls[0]?.[1].body.length).toBeGreaterThan(0)
  })
})

describe('dominevo-app group face (planning#1259)', () => {
  it('hands the face a group put on the notification to the push as the sender identity', async () => {
    const { provider, send } = setup()
    await provider.send({
      targetId: appTargetId(31),
      notification: {
        ...NOTIFICATION,
        face: { id: 'g-1', name: 'Famiglia', glyph: 'home', color: '#10B981' },
      },
    })
    expect(send.mock.calls[0]?.[2]).toEqual({
      id: 'g-1',
      name: 'Famiglia',
      glyph: 'home',
      color: '#10B981',
    })
  })

  it('carries the image of the face to the push (planning#1281)', async () => {
    const { provider, send } = setup()
    const image = { artifactId: 'art_AAAAAAAAAAAAAAAAAAAAAA' }
    await provider.send({
      targetId: appTargetId(31),
      notification: {
        ...NOTIFICATION,
        face: { id: 'g-1', name: 'Famiglia', glyph: 'home', image, color: '#10B981' },
      },
    })
    expect(send.mock.calls[0]?.[2]).toMatchObject({ image })
  })

  it('declares that the kind shows a sender face', async () => {
    const { provider } = setup()
    const kinds = await provider.listTargetKinds({})
    expect(kinds[0]?.caps.senderFace).toBe(true)
  })
})
