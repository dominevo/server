import type { MediaCommandsDescription, RemoteBinding } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  filterRoleRows,
  groupRoleRows,
  POWER_STYLES,
  roleRows,
  setPowerStyle,
  sourcesByKind,
  statusCounts,
} from '../media-commands-model'
import { EMPTY_REMOTE_EDITOR_CONFIG } from '../remote-editor-config'

const BINDING: RemoteBinding = {
  action: { kind: 'cap', deviceId: 7, cap: 'ir-transmitter', method: 'send' },
}

const DESCRIBED: MediaCommandsDescription = {
  roles: [
    { role: 'power', resolution: 'native', label: 'Power' },
    { role: 'volume_up', resolution: 'own-method', label: 'Volume up' },
    { role: 'mute', resolution: 'override', label: 'Mute' },
    { role: 'guide', resolution: 'absent', label: 'Guide' },
    { role: 'custom:hdmi_1', resolution: 'absent', label: 'hdmi 1' },
  ],
  power: 'toggle',
  sources: [],
}

describe('roleRows', () => {
  it('keeps unresolved roles in the list and maps each resolution to a status', () => {
    const rows = roleRows(DESCRIBED, EMPTY_REMOTE_EDITOR_CONFIG)
    expect(rows.map((r) => [r.role, r.status])).toEqual([
      ['power', 'native'],
      ['volume_up', 'native'],
      ['mute', 'restored'],
      ['guide', 'missing'],
      ['custom:hdmi_1', 'missing'],
    ])
  })

  it('reads the draft first: a role the draft binds is bound, one it dropped is restored', () => {
    const draft = {
      ...EMPTY_REMOTE_EDITOR_CONFIG,
      bindings: { guide: BINDING, mute: BINDING },
    }
    const rows = roleRows(DESCRIBED, draft)
    expect(rows.find((r) => r.role === 'guide')?.status).toBe('bound')
    expect(rows.find((r) => r.role === 'mute')?.status).toBe('bound')
    const dropped = roleRows(DESCRIBED, {
      ...draft,
      bindings: { guide: BINDING },
    })
    expect(dropped.find((r) => r.role === 'mute')?.status).toBe('restored')
  })

  it('lists a custom button the server has not seen yet, named by the draft', () => {
    const draft = {
      ...EMPTY_REMOTE_EDITOR_CONFIG,
      bindings: { 'custom:netflix': BINDING },
      customButtons: [{ key: 'netflix', name: 'Netflix' }],
    }
    const row = roleRows(DESCRIBED, draft).find((r) => r.role === 'custom:netflix')
    expect(row).toMatchObject({
      status: 'bound',
      label: 'Netflix',
      group: 'other',
    })
  })

  it('is empty while the description is unanswered', () => {
    expect(roleRows(undefined, EMPTY_REMOTE_EDITOR_CONFIG)).toEqual([])
  })
})

describe('counts, filter, groups', () => {
  const rows = roleRows(DESCRIBED, EMPTY_REMOTE_EDITOR_CONFIG)

  it('counts a restored role with the native ones', () => {
    expect(statusCounts(rows)).toEqual({
      all: 5,
      native: 3,
      bound: 0,
      missing: 2,
    })
  })

  it('filters by bucket and by a name or role search, case-blind', () => {
    expect(filterRoleRows(rows, 'missing', '').map((r) => r.role)).toEqual([
      'guide',
      'custom:hdmi_1',
    ])
    expect(filterRoleRows(rows, 'all', ' VOLUME ').map((r) => r.role)).toEqual(['volume_up'])
    expect(filterRoleRows(rows, 'native', 'guide')).toEqual([])
  })

  it('groups in the vocabulary order and leaves an empty group out', () => {
    expect(groupRoleRows(rows).map((g) => [g.group, g.rows.length])).toEqual([
      ['power', 1],
      ['volume', 2],
      ['other', 2],
    ])
  })
})

describe('power and sources', () => {
  it('offers the three styles and changes only the style', () => {
    expect(POWER_STYLES).toEqual(['auto', 'discrete', 'toggle'])
    const next = setPowerStyle(EMPTY_REMOTE_EDITOR_CONFIG, 'toggle')
    expect(next.power).toBe('toggle')
    expect(setPowerStyle(next, 'toggle')).toBe(next)
  })

  it('groups sources by kind in kind order, keeping declaration order', () => {
    const groups = sourcesByKind([
      { id: 'a', name: 'Netflix', kind: 'app' },
      { id: 'b', name: 'Rai 1', kind: 'channel', number: '1' },
      { id: 'c', name: 'Rai 2', kind: 'channel', number: '2' },
    ])
    expect(groups.map((g) => [g.kind, g.sources.map((s) => s.id)])).toEqual([
      ['channel', ['b', 'c']],
      ['app', ['a']],
    ])
  })
})
