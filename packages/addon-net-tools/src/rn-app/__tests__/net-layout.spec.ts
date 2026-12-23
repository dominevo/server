import { describe, expect, it } from 'vitest'
import {
  DUAL_PANE_MIN_WIDTH,
  machineRows,
  netLayout,
  paneCount,
  resolveSecondPane,
  secondPaneChoices,
} from '../net-layout.js'

const host = (id: string, label: string, shares: readonly string[], favourite = false) => ({
  id,
  label,
  address: `192.0.2.${id.length}`,
  favourite,
  shares: shares.map((s) => ({ id: s, name: s, label: null })),
})

describe('netLayout', () => {
  it('keeps the phone layout under the wide breakpoint and the wide one from it on', () => {
    expect(netLayout(390, 720)).toBe('phone')
    expect(netLayout(719, 720)).toBe('phone')
    expect(netLayout(720, 720)).toBe('wide')
    expect(netLayout(1440, 720)).toBe('wide')
  })
})

describe('paneCount', () => {
  it('shows two file panes only where both have room', () => {
    expect(paneCount(DUAL_PANE_MIN_WIDTH - 1)).toBe(1)
    expect(paneCount(DUAL_PANE_MIN_WIDTH)).toBe(2)
  })
})

describe('secondPaneChoices', () => {
  const hosts = [host('a', 'Alpha', ['s1']), host('bb', 'Beta', ['s2', 's3']), host('ccc', 'Gamma', [])]
  it('offers every other machine that has a folder to browse', () => {
    expect(secondPaneChoices(hosts, 'a').map((h) => h.id)).toEqual(['bb'])
  })
  it('never offers the machine of the first pane: a transfer needs two machines', () => {
    expect(secondPaneChoices(hosts, 'bb').map((h) => h.id)).toEqual(['a'])
  })
})

describe('resolveSecondPane', () => {
  const hosts = [host('a', 'Alpha', ['s1']), host('bb', 'Beta', ['s2', 's3'])]
  it('keeps a valid choice', () => {
    expect(resolveSecondPane({ hostId: 'bb', shareId: 's3' }, hosts, 'a')).toEqual({
      hostId: 'bb',
      shareId: 's3',
    })
  })
  it('falls back to the first folder when the share is gone', () => {
    expect(resolveSecondPane({ hostId: 'bb', shareId: 'zz' }, hosts, 'a')).toEqual({
      hostId: 'bb',
      shareId: 's2',
    })
  })
  it('drops a choice that became the first pane and picks another machine', () => {
    expect(resolveSecondPane({ hostId: 'a', shareId: 's1' }, hosts, 'a')).toEqual({
      hostId: 'bb',
      shareId: 's2',
    })
  })
  it('is null when no other machine has a folder', () => {
    expect(resolveSecondPane(null, [hosts[0]!], 'a')).toBeNull()
  })
})

describe('machineRows', () => {
  it('puts favourites first, then open machines, then the rest, each by name', () => {
    const hosts = [
      host('z', 'Zeta', []),
      host('o', 'Omega', []),
      host('f', 'Foxtrot', [], true),
      host('a', 'Alpha', []),
    ]
    const rows = machineRows(hosts, ['o'], 'o')
    expect(rows.map((r) => r.id)).toEqual(['f', 'o', 'a', 'z'])
    expect(rows.find((r) => r.id === 'o')).toMatchObject({ open: true, active: true })
    expect(rows.find((r) => r.id === 'f')).toMatchObject({ favourite: true, open: false, active: false })
  })
})
