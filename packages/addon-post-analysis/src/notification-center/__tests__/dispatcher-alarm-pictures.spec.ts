/**
 * The alarm's own notification (D1321): one picture per camera that saw the incident where the
 * notifier takes several, the incident's mosaic (D705) where it takes one.
 */
import { describe, expect, it, vi } from 'vitest'
import { alarmIncidentGroup } from '../alarm/alarm-incident-group.js'
import { NC_ALARM_CAMERA_PICTURES_MAX, alarmCameraTiles } from '../alarm/alarm-camera-tiles.js'
import type { NcTargetRef } from '../dispatcher.js'
import type { NcOutboxEntry, NcOutboxPayload } from '../outbox.js'
import type { NcRuleFireRef, NcSystemEventSubject } from '../rule-engine.js'
import {
  MOSAIC,
  ONE_PICTURE,
  OWNERS,
  SEVERAL,
  T0,
  groupOf,
  linkedRow,
  picturesHarness,
  shippedOwners,
} from './support/camera-pictures-fixtures.js'

const TRACK_201 = 'track-of-201'
const TRACK_101 = 'track-of-101'

/** A contact linked to two cameras set the alarm off. */
const SOURCE: NcRuleFireRef = {
  ruleId: 'rule-door',
  ruleName: 'Door',
  deviceId: 101,
  recordId: 'sev-1',
  timestamp: T0,
  zones: [],
  trackId: MOSAIC,
  linkedMedia: {
    mosaicOwnerId: MOSAIC,
    cameras: [
      { ownerId: OWNERS[101], cameraId: 101 },
      { ownerId: OWNERS[102], cameraId: 102 },
    ],
  },
}

function detection(deviceId: number, trackId: string): NcRuleFireRef {
  return {
    ruleId: 'rule-person',
    ruleName: 'Person',
    deviceId,
    recordId: `ev-${trackId}`,
    trackId,
    timestamp: T0 + 100,
    className: 'person',
    zones: [],
  }
}

function alarmEvent(followers: readonly NcRuleFireRef[]): NcSystemEventSubject {
  return {
    kind: 'alarm-triggered',
    subject: 'alarm',
    title: 'Alarm',
    body: 'The alarm went off',
    data: {},
    alarmSource: SOURCE,
    alarmFollowers: followers,
  }
}

function alarmRow(
  target: NcTargetRef,
  followers: readonly NcRuleFireRef[],
  payload: Partial<NcOutboxPayload> = {},
): NcOutboxEntry {
  const base = linkedRow(target)
  const systemEvent = alarmEvent(followers)
  const group = alarmIncidentGroup(systemEvent, T0 + 200)
  return {
    ...base,
    recordKind: 'system-event',
    payload: {
      ruleName: 'alarm',
      delivery: 'system-event',
      priority: 2,
      media: 'best',
      mediaImage: 'clean',
      ...(group === undefined ? {} : { group }),
      ...payload,
      subject: {
        deviceId: 101,
        className: 'alarm',
        zones: [],
        timestamp: T0 + 200,
        trackId: MOSAIC,
        linkedMedia: SOURCE.linkedMedia,
        systemEvent,
      },
    },
  }
}

const OWNERS_ALL = [OWNERS[101], OWNERS[102], MOSAIC, TRACK_201, TRACK_101]

describe('an alarm several cameras saw', () => {
  it('ships one picture per camera, the source first, and composes nothing', async () => {
    const renderMosaic = vi.fn()
    const h = await picturesHarness({
      targets: [SEVERAL],
      owners: OWNERS_ALL,
      deps: { renderMosaic },
    })
    await h.dispatcher.deliver(alarmRow(SEVERAL, [detection(201, TRACK_201)]))
    const sent = h.sends[0]?.notification.attachments
    expect(shippedOwners(h, sent)).toEqual([OWNERS[101], OWNERS[102], TRACK_201])
    expect(sent?.slice(1).map((a) => a.name)).toEqual(['camera-102.jpg', 'camera-201.jpg'])
    expect(renderMosaic).not.toHaveBeenCalled()
  })

  it('shows a camera two matches share once', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: OWNERS_ALL })
    await h.dispatcher.deliver(
      alarmRow(SEVERAL, [detection(101, TRACK_101), detection(201, TRACK_201)]),
    )
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([
      OWNERS[101],
      OWNERS[102],
      TRACK_201,
    ])
  })

  it("falls back to a track's own picture of a camera whose photograph never landed", async () => {
    const h = await picturesHarness({
      targets: [SEVERAL],
      owners: OWNERS_ALL,
      missing: [OWNERS[101]],
    })
    await h.dispatcher.deliver(
      alarmRow(SEVERAL, [detection(101, TRACK_101), detection(201, TRACK_201)]),
    )
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([
      TRACK_101,
      OWNERS[102],
      TRACK_201,
    ])
  })

  it('names the camera that has no picture and lets the next one lead', async () => {
    const h = await picturesHarness({
      targets: [SEVERAL],
      owners: OWNERS_ALL,
      missing: [OWNERS[101]],
    })
    await h.dispatcher.deliver(alarmRow(SEVERAL, [detection(201, TRACK_201)]))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([OWNERS[102], TRACK_201])
    expect(h.lines).toContainEqual(
      expect.objectContaining({
        msg: 'alarm notification: a camera has no picture and is left out',
        deviceId: 101,
      }),
    )
  })

  it('gives a notifier that takes one the mosaic of the incident', async () => {
    const h = await picturesHarness({ targets: [ONE_PICTURE], owners: OWNERS_ALL })
    await h.dispatcher.deliver(alarmRow(ONE_PICTURE, [detection(201, TRACK_201)]))
    const sent = h.sends[0]?.notification.attachments
    expect(sent).toHaveLength(1)
    expect(sent?.[0]?.name).toBe('mosaic.jpg')
  })

  it('gives a notifier with less room than cameras the mosaic', async () => {
    const two: NcTargetRef = { ...SEVERAL, attachmentRoom: { max: 2, mediaTypes: ['image'] } }
    const h = await picturesHarness({ targets: [two], owners: OWNERS_ALL })
    await h.dispatcher.deliver(alarmRow(two, [detection(201, TRACK_201)]))
    expect(h.sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['mosaic.jpg'])
  })

  it('shows every camera of a match in the mosaic, whichever picture the match carried', () => {
    const ofOneCamera: NcRuleFireRef = { ...SOURCE, trackId: OWNERS[101] }
    const ofAMarker: NcRuleFireRef = { ...SOURCE, trackId: 'marker-track', eventId: 'e-7' }
    for (const source of [ofOneCamera, ofAMarker]) {
      const event = { ...alarmEvent([detection(201, TRACK_201)]), alarmSource: source }
      const members = alarmIncidentGroup(event, T0 + 200)?.members
      expect(members?.map(({ trackId }) => trackId)).toEqual([MOSAIC, TRACK_201])
      expect(members?.[0]).not.toHaveProperty('eventId')
    }
  })

  it('gives each member of a group what it takes', async () => {
    const group = groupOf(SEVERAL, ONE_PICTURE)
    const h = await picturesHarness({ targets: [group, SEVERAL, ONE_PICTURE], owners: OWNERS_ALL })
    await h.dispatcher.deliver(alarmRow(group, [detection(201, TRACK_201)]))
    const sent = h.sends[0]?.notification
    expect(sent?.attachments).toHaveLength(3)
    expect(sent?.memberAttachments?.[ONE_PICTURE.id]?.map((a) => a.name)).toEqual(['mosaic.jpg'])
  })

  it('keeps the mosaic when the rule stored it', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: OWNERS_ALL })
    await h.dispatcher.deliver(
      alarmRow(SEVERAL, [detection(201, TRACK_201)], { mediaLinkedCameras: 'mosaic' }),
    )
    expect(h.sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['mosaic.jpg'])
  })

  it('set off by one device linked to two cameras alone, ships both of them', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: OWNERS_ALL })
    await h.dispatcher.deliver(alarmRow(SEVERAL, []))
    expect(shippedOwners(h, h.sends[0]?.notification.attachments)).toEqual([
      OWNERS[101],
      OWNERS[102],
    ])
  })
})

describe('the summary of a grouped detection', () => {
  it('keeps its mosaic whatever the setting says', async () => {
    const h = await picturesHarness({ targets: [SEVERAL], owners: OWNERS_ALL })
    const row = alarmRow(SEVERAL, [detection(201, TRACK_201)])
    const { systemEvent: _alarm, linkedMedia: _set, ...subject } = row.payload.subject
    await h.dispatcher.deliver({ ...row, payload: { ...row.payload, subject } })
    expect(h.sends[0]?.notification.attachments?.map((a) => a.name)).toEqual(['mosaic.jpg'])
  })
})

describe('alarmCameraTiles', () => {
  it('stops at the cameras the roomiest notifier takes', () => {
    const many = Array.from({ length: 15 }, (_, i) => detection(300 + i, `t-${String(i)}`))
    const cameras = new Set(alarmCameraTiles(alarmEvent(many)).map((t) => t.cameraId))
    expect(cameras.size).toBe(NC_ALARM_CAMERA_PICTURES_MAX)
    expect([...cameras].slice(0, 3)).toEqual([101, 102, 300])
  })
})
