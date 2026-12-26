import { describe, expect, it } from 'vitest'
import {
  appTargetIdOf,
  buildGroupLists,
  canManage,
  currentMuteChoice,
  groupDraftOf,
  groupNameProblem,
  groupValues,
  phoneOf,
  storableColors,
  membersWithDevice,
  muteInputFor,
  sameDraft,
  type GroupInstance,
  type MuteScope,
  lookOf,
} from '../groups-model.js'

const NOW = new Date(2026, 11, 23, 15, 30).getTime()
function instance(id: string, extra: Partial<GroupInstance> = {}): GroupInstance {
  return { id, name: id, kind: 'group', own: false, formValues: {}, ...extra }
}
const lists = (over: Partial<Parameters<typeof buildGroupLists>[0]>) =>
  buildGroupLists({
    memberships: [],
    instances: [],
    mutes: [],
    faces: new Map(),
    userId: 'u1',
    unreadKnown: true,
    ...over,
  })

describe('who manages a group', () => {
  it('manages only what the hub served for editing, never a guess', () => {
    expect(canManage(undefined)).toBe(false)
    expect(canManage(instance('g'))).toBe(true)
    expect(canManage(instance('g', { allows: { edit: false, delete: false } }))).toBe(false)
  })

  it('shows a member who is served no row the mute and the history only', () => {
    const { house } = lists({ memberships: [{ groupId: 'g1', name: 'Door', unread: 2 }] })
    expect(house).toHaveLength(1)
    expect(house[0]?.manage).toBe(false)
    expect(house[0]?.member).toBe(true)
  })

  it('splits what the person owns from the house groups, and lists a managed group they are not in', () => {
    const own = instance('g1', { formValues: { ownerUserId: 'u1' } })
    const shared = instance('g2', { formValues: { ownerUserId: 'u2' } })
    const out = lists({
      instances: [own, shared],
      memberships: [{ groupId: 'g1', name: 'Mine', unread: 0 }],
    })
    expect(out.mine.map((r) => r.id)).toEqual(['g1'])
    expect(out.house.map((r) => r.id)).toEqual(['g2'])
    expect(out.house[0]?.member).toBe(false)
    expect(out.house[0]?.manage).toBe(true)
  })

  it('shows no unread number when the counts could not be read', () => {
    const out = lists({
      memberships: [{ groupId: 'g1', name: 'Door', unread: 0 }],
      unreadKnown: false,
    })
    expect(out.house[0]?.unread).toBeNull()
  })

  it('attaches the mute of this phone to its group', () => {
    const mute: MuteScope = {
      scopeId: 'g1',
      kind: 'group',
      name: 'Door',
      muted: true,
      mutedUntil: null,
    }
    const out = lists({ memberships: [{ groupId: 'g1', name: 'Door', unread: 0 }], mutes: [mute] })
    expect(out.house[0]?.mute).toEqual(mute)
  })
})

describe('the look of a group', () => {
  const IMAGE = 'art_AAAAAAAAAAAAAAAAAAAAAA'

  it('names the artifact of the stored image, next to the glyph and the colour', () => {
    const image = { artifactId: IMAGE, original: { artifactId: 'art_BBBBBBBBBBBBBBBBBBBBBB' } }
    expect(lookOf({ glyph: 'door', color: '#112233', image })).toEqual({
      glyph: 'door',
      color: '#112233',
      imageId: IMAGE,
    })
  })

  it.each([
    [undefined],
    [null],
    [{ hash: 'x' }],
    [{ artifactId: '../../auth/me' }],
  ])('has no image for %j', (image) => {
    expect(lookOf({ image }).imageId).toBeNull()
  })

  it('a house group whose row is not served wears the face the hub lists for the phone', () => {
    const face = { glyph: 'car', color: null, imageId: IMAGE } as const
    const out = lists({
      memberships: [
        { groupId: 'g1', name: 'Car', unread: 0 },
        { groupId: 'g2', name: 'Door', unread: 0 },
      ],
      instances: [instance('g2', { formValues: { glyph: 'door' } })],
      faces: new Map([
        ['g1', face],
        ['g2', face],
      ]),
    })
    expect(out.house.map((r) => r.look)).toEqual([
      face,
      { glyph: 'door', color: null, imageId: null },
    ])
  })
})

describe('mute on this phone', () => {
  it('asks for the instant each segment means', () => {
    expect(muteInputFor('off', NOW)).toEqual({ mode: 'off' })
    expect(muteInputFor('forever', NOW)).toEqual({ mode: 'forever' })
    expect(muteInputFor('1h', NOW)).toEqual({ mode: 'until', until: NOW + 3_600_000 })
    expect(muteInputFor('8h', NOW)).toEqual({ mode: 'until', until: NOW + 8 * 3_600_000 })
    expect(muteInputFor('tomorrow', NOW)).toEqual({
      mode: 'until',
      until: new Date(2026, 11, 24, 8).getTime(),
    })
  })

  it('reads a stored mute back as a segment', () => {
    expect(currentMuteChoice({ muted: false, mutedUntil: null }, NOW)).toBe('off')
    expect(currentMuteChoice({ muted: true, mutedUntil: null }, NOW)).toBe('forever')
    expect(currentMuteChoice({ muted: true, mutedUntil: NOW + 1_800_000 }, NOW)).toBe('1h')
    expect(currentMuteChoice({ muted: true, mutedUntil: NOW - 1 }, NOW)).toBe('off')
    expect(currentMuteChoice({ muted: true, mutedUntil: NOW + 5 * 86_400_000 }, NOW)).toBeNull()
  })

  it('says why this phone is not found, and never guesses', () => {
    const devices = [
      { deviceId: 1, name: 'Phone A' },
      { deviceId: 2, name: 'Phone B' },
      { deviceId: 3, name: 'Phone B' },
    ]
    expect(phoneOf(devices, 'Phone A')).toEqual({ kind: 'found', deviceId: 1 })
    expect(phoneOf(devices, 'Phone B')).toEqual({ kind: 'ambiguous', name: 'Phone B' })
    expect(phoneOf(devices, 'Nope')).toEqual({ kind: 'none', name: 'Nope' })
    expect(phoneOf(devices, null)).toEqual({ kind: 'none', name: null })
  })
})

describe('the members a write keeps', () => {
  const stored = {
    members: [{ targetId: 'tg-other', minPriority: 4 }, { targetId: appTargetIdOf(1) }],
  }

  it('keeps every other member whole, policy included', () => {
    const next = membersWithDevice(stored, 2, true)
    expect(next).toEqual([...stored.members, { targetId: appTargetIdOf(2) }])
    expect(membersWithDevice(stored, 1, false)).toEqual([{ targetId: 'tg-other', minPriority: 4 }])
    expect(membersWithDevice(stored, 1, true)).toEqual(stored.members)
  })

  it('builds the values of a save from the draft: look set, others untouched', () => {
    const devices = [
      { deviceId: 1, name: 'A' },
      { deviceId: 2, name: 'B' },
    ]
    const draft = { name: 'Door', glyph: 'door' as const, color: '#112233', devices: [2] }
    expect(groupValues(draft, stored, devices)).toEqual({
      glyph: 'door',
      color: '#112233',
      members: [{ targetId: 'tg-other', minPriority: 4 }, { targetId: appTargetIdOf(2) }],
    })
  })

  it('reads a draft back from the stored group and tells a change from none', () => {
    const devices = [{ deviceId: 1, name: 'A' }]
    const inst = instance('g', {
      name: 'Door',
      formValues: { ...stored, glyph: 'door', color: '#112233' },
    })
    const draft = groupDraftOf(inst, devices)
    expect(draft).toEqual({ name: 'Door', glyph: 'door', color: '#112233', devices: [1] })
    expect(sameDraft(draft, { ...draft, name: ' Door ' })).toBe(true)
    expect(sameDraft(draft, { ...draft, devices: [] })).toBe(false)
  })

  it('refuses an empty or over-long name', () => {
    expect(groupNameProblem('  ')).toBe('empty')
    expect(groupNameProblem('x'.repeat(61))).toBe('long')
    expect(groupNameProblem('Door')).toBeNull()
  })
})

describe('the colours a group can wear', () => {
  it('offers each colour once, the first token that carries it, and only stored forms', () => {
    const out = storableColors([
      { id: 'info', color: '#60a5fa' },
      { id: 'categoryA', color: '#60A5FA' },
      { id: 'danger', color: '#f87171' },
      { id: 'weird', color: 'rgb(1,2,3)' },
    ])
    expect(out.map((c) => c.id)).toEqual(['info', 'danger'])
  })
})
