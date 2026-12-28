import { describe, expect, it } from 'vitest'
import type { TargetKindCaps } from '../../capabilities/notification-output.cap.js'
import type { Notification } from '../../interfaces/notification.js'
import type { CarriedBlocks } from '../../schemas/notification-blocks.js'
import { prepareNotification } from '../degrade-engine.js'
import {
  clampToCaps,
  decideMember,
  escalationNeeded,
  groupMembersOf,
  renderMemberTemplate,
  shapeForMember,
} from '../notifier-group.js'

const BASE: Notification = {
  title: 'Door',
  body: 'Front door opened',
  format: 'text',
  priority: 3,
  attachments: [{ mediaType: 'image', url: '/a.jpg' }],
  actions: [{ id: 'ack', label: 'Ack' }],
  metadata: { camera: 'Porch' },
}

function caps(over: Partial<TargetKindCaps>): TargetKindCaps {
  return {
    attachments: { mediaTypes: [], mode: 'url', max: 0 },
    actions: 0,
    levels: [],
    format: ['text'],
    clickUrl: false,
    sound: false,
    ttl: false,
    bodyMaxLen: 100,
    ...over,
  }
}

describe('groupMembersOf', () => {
  it('reads valid rows and names the invalid ones', () => {
    const read = groupMembersOf({
      members: [{ targetId: 'a', minPriority: 2 }, { targetId: '' }, 'junk'],
    })
    expect(read.members).toEqual([{ targetId: 'a', minPriority: 2 }])
    expect(read.invalid).toBe(2)
  })
  it('an absent members key is an empty group', () => {
    expect(groupMembersOf({})).toEqual({ members: [], invalid: 0 })
  })
})

describe('decideMember', () => {
  const at = Date.UTC(2026, 10, 20, 12, 0)
  it('sends a plain member', () => {
    expect(
      decideMember({
        member: { targetId: 'a' },
        notification: BASE,
        nowMs: at,
      }),
    ).toEqual({
      send: true,
    })
  })
  it('skips a disabled member', () => {
    expect(
      decideMember({
        member: { targetId: 'a', enabled: false },
        notification: BASE,
        nowMs: at,
      }),
    ).toEqual({ send: false, reason: 'member-disabled' })
  })
  it('skips below minPriority', () => {
    expect(
      decideMember({
        member: { targetId: 'a', minPriority: 4 },
        notification: BASE,
        nowMs: at,
      }),
    ).toEqual({ send: false, reason: 'below-min-priority' })
  })
  it('skips outside the schedule', () => {
    const member = {
      targetId: 'a',
      when: {
        kind: 'schedule' as const,
        schedule: {
          timezone: 'UTC',
          windows: [{ days: [0], startMinute: 0, endMinute: 60 }],
        },
      },
    }
    expect(decideMember({ member, notification: BASE, nowMs: at })).toEqual({
      send: false,
      reason: 'schedule-inactive',
    })
  })
  it('alarm gate: state in the set sends, outside skips, unreadable skips with its own reason', () => {
    const member = {
      targetId: 'a',
      when: {
        kind: 'alarm' as const,
        deviceId: 7,
        states: ['armed_away' as const],
      },
    }
    expect(
      decideMember({
        member,
        notification: BASE,
        nowMs: at,
        alarmState: 'armed_away',
      }),
    ).toEqual({
      send: true,
    })
    expect(
      decideMember({
        member,
        notification: BASE,
        nowMs: at,
        alarmState: 'disarmed',
      }),
    ).toEqual({
      send: false,
      reason: 'alarm-state',
    })
    expect(decideMember({ member, notification: BASE, nowMs: at, alarmState: null })).toEqual({
      send: false,
      reason: 'alarm-unreadable',
    })
  })
})

describe('shapeForMember', () => {
  it('title-only member (Alexa) gets no body, attachments or actions', () => {
    const shaped = shapeForMember({ targetId: 'a', fields: ['title'] }, BASE)
    expect(shaped.title).toBe('Door')
    expect(shaped.body).toBe('')
    expect(shaped.attachments).toBeUndefined()
    expect(shaped.actions).toBeUndefined()
  })
  it('absent fields keep everything; templates rewrite title and body', () => {
    const shaped = shapeForMember(
      {
        targetId: 'a',
        templates: { body: '{{camera}}: {{body}} (p{{priority}})' },
      },
      BASE,
    )
    expect(shaped.body).toBe('Porch: Front door opened (p3)')
    expect(shaped.attachments).toHaveLength(1)
  })
  describe('the blocks of a message (planning#1614)', () => {
    const blocks: CarriedBlocks = {
      blocks: [{ kind: 'list', sections: [{ rows: [{ title: 'Photos' }] }] }],
      left: 0,
      more: '+{{count}}',
      body: 'said',
    }
    const listed: Notification = { ...BASE, blocks }

    it('go to a member as they are', () => {
      expect(shapeForMember({ targetId: 'a' }, listed).blocks).toEqual(blocks)
    })
    it('stay beside a body the member words itself, and do not replace it', () => {
      const shaped = shapeForMember(
        { targetId: 'a', templates: { body: 'Look: {{body}}' } },
        listed,
      )
      expect(shaped.blocks).toEqual({ ...blocks, body: 'own' })
      expect(prepareNotification(caps({}), shaped).body).toBe('Look: Front door opened')
    })
    it('go with the body for a member that takes none', () => {
      const shaped = shapeForMember({ targetId: 'a', fields: ['title'] }, listed)
      expect(shaped.blocks).toBeUndefined()
      expect(prepareNotification(caps({}), shaped).body).toBe('')
    })
  })
  it('renderMemberTemplate leaves an unknown variable empty', () => {
    expect(renderMemberTemplate('x{{nope}}y', BASE)).toBe('xy')
  })
})

describe('clampToCaps', () => {
  it('limits body, attachments, actions, sound and click URL to the kind', () => {
    const clamped = clampToCaps(
      {
        ...BASE,
        body: 'abcdefgh',
        sound: 'bell',
        clickUrl: '/x',
        attachments: [
          { mediaType: 'image', url: '/a.jpg' },
          { mediaType: 'video', url: '/a.mp4' },
        ],
        actions: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
      },
      caps({
        bodyMaxLen: 3,
        attachments: { mediaTypes: ['image'], mode: 'url', max: 1 },
        actions: 1,
      }),
    )
    expect(clamped.body).toBe('abc')
    expect(clamped.attachments).toEqual([{ mediaType: 'image', url: '/a.jpg' }])
    expect(clamped.actions).toHaveLength(1)
    expect(clamped.sound).toBeUndefined()
    expect(clamped.clickUrl).toBeUndefined()
  })
  it('drops a level the member kind does not declare, keeps one it does', () => {
    const withLevel = { ...BASE, level: 'critical' }
    expect(clampToCaps(withLevel, caps({})).level).toBeUndefined()
    expect(
      clampToCaps(withLevel, caps({ levels: [{ id: 'critical', label: 'C', ordinal: 5 }] })).level,
    ).toBe('critical')
  })
})

describe('a stored member filter', () => {
  it('no longer skips: the content filter is gone (planning#1259)', () => {
    const stored = { targetId: 'a', filter: { classes: ['car'] } }
    const person: Notification = {
      ...BASE,
      metadata: { eventKind: 'detection', className: 'Person' },
    }
    expect(decideMember({ member: stored, notification: person, nowMs: 0 })).toEqual({ send: true })
  })
})

describe('escalationNeeded', () => {
  const fallback = { targetId: 'b', onlyIfUndelivered: ['a'] }

  it('a member with no escalation rule is always needed', () => {
    expect(escalationNeeded({ targetId: 'b' }, [{ targetId: 'a', status: 'sent' }])).toBe(true)
  })

  it('is not needed once the primary was delivered, now or on an earlier attempt', () => {
    expect(escalationNeeded(fallback, [{ targetId: 'a', status: 'sent' }])).toBe(false)
    expect(
      escalationNeeded(fallback, [
        { targetId: 'a', status: 'skipped', reason: 'already-delivered' },
      ]),
    ).toBe(false)
  })

  it('is not needed when the person of the primary stopped the camera (planning#1504)', () => {
    expect(
      escalationNeeded(fallback, [{ targetId: 'a', status: 'skipped', reason: 'stopped' }]),
    ).toBe(false)
  })

  it('a stopped primary is no delivery: the others it stands beside still decide (planning#1504)', () => {
    const bob = { targetId: 'bob', onlyIfUndelivered: ['alice', 'carol'] }
    const alice = { targetId: 'alice', status: 'skipped', reason: 'stopped' } as const
    const carol = { targetId: 'carol', status: 'failed', error: 'x' } as const
    expect(escalationNeeded(bob, [alice, carol])).toBe(true)
    expect(escalationNeeded(bob, [alice, { targetId: 'carol', status: 'sent' }])).toBe(false)
    expect(escalationNeeded(bob, [alice, { ...alice, targetId: 'carol' }])).toBe(false)
  })

  it('is not needed while the primary is pending: it has not failed (planning#1177)', () => {
    expect(escalationNeeded(fallback, [{ targetId: 'a', status: 'pending' }])).toBe(false)
  })

  it('is needed when the primary failed, was skipped, or has no outcome', () => {
    expect(escalationNeeded(fallback, [{ targetId: 'a', status: 'failed', error: 'x' }])).toBe(true)
    expect(
      escalationNeeded(fallback, [{ targetId: 'a', status: 'skipped', reason: 'throttled' }]),
    ).toBe(true)
    expect(escalationNeeded(fallback, [])).toBe(true)
  })

  it('with several primaries, one delivery is enough', () => {
    const member = { targetId: 'c', onlyIfUndelivered: ['a', 'b'] }
    expect(
      escalationNeeded(member, [
        { targetId: 'a', status: 'failed', error: 'x' },
        { targetId: 'b', status: 'sent' },
      ]),
    ).toBe(false)
  })
})
