/** The tile of the administrators: what each view says at each size, and what it says when nobody knows. */
import type { ClusterSummary, RecordingSummary, SystemSummary } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type SystemContext,
  type SystemRead,
  systemBoard,
  systemFace,
  systemViewOf,
} from '../system'

const HOUR = 3_600_000
const NOW = 1_000 * HOUR
const say: SystemContext['say'] = (key, vars) =>
  vars === undefined ? key : `${key}(${Object.values(vars).join(',')})`
const context: SystemContext = { say, now: NOW, clock: (at) => `at${at}`, language: 'en' }

const part = (count: number | null, state: 'fine' | 'attention' | 'unknown' = 'attention') => ({
  state,
  count,
  unread: count === null ? null : 0,
  worst: [],
})
const SUMMARY: SystemSummary = {
  status: 'ok',
  checkedAt: 1,
  freshUntil: 2,
  batteries: part(7),
  consumables: part(4),
  offline: part(3),
  nodesDown: part(1),
  updates: part(2),
  storage: { ...part(null, 'unknown'), class: null, usedPercent: null, freeBytes: null },
}
const node = (name: string, cpu: number | null, ram: number | null, downSince?: number) => ({
  nodeId: name,
  name,
  isHub: name === 'Hub',
  online: downSince === undefined,
  downSince: downSince ?? null,
  cpuPercent: cpu,
  cpuState: cpu !== null && cpu > 80 ? ('attention' as const) : ('fine' as const),
  memoryPercent: ram,
  memoryState: 'fine' as const,
})
const CLUSTER: ClusterSummary = {
  status: 'ok',
  checkedAt: 1,
  freshUntil: 2,
  nodes: {
    state: 'read',
    total: 4,
    online: 3,
    complete: true,
    rows: [
      node('Hub', 34, 61),
      node('Study', 86, 48),
      node('Cellar', 12, null),
      node('Garage', null, null, NOW - 5 * HOUR),
    ],
  },
  analysis: { framesPerSecond: null, camerasAnalysed: null, camerasTotal: null, unread: 0 },
  hottest: null,
}
const camera = (
  deviceId: number,
  name: string,
  state: 'stopped' | 'unread' | 'recording' | 'waiting',
  daysKept: number | null = null,
) => ({
  deviceId,
  name,
  state,
  stoppedSince: state === 'stopped' ? NOW - 2 * HOUR : null,
  daysKept,
})
const TB = 1024 ** 4
const RECORDINGS: RecordingSummary = {
  status: 'ok',
  checkedAt: 1,
  freshUntil: 2,
  cameras: {
    state: 'read',
    total: 8,
    recording: 7,
    stopped: 1,
    waiting: 0,
    unread: 0,
    rows: [
      camera(1, 'Garden', 'stopped'),
      camera(2, 'Entrance', 'recording', 14),
      camera(3, 'Gate', 'recording', 1),
      camera(4, 'Yard', 'unread'),
    ],
  },
  storage: {
    state: 'read',
    classes: [
      {
        class: 'recordings',
        name: 'Footage',
        state: 'fine',
        usedPercent: 68,
        usedBytes: 2.6 * TB,
        freeBytes: 1.2 * TB,
        totalBytes: 3.8 * TB,
        heldBytes: null,
        unread: 0,
      },
      {
        class: 'eventMedia',
        name: 'Events',
        state: 'unknown',
        usedPercent: null,
        usedBytes: null,
        freeBytes: null,
        totalBytes: null,
        heldBytes: null,
        unread: 1,
      },
    ],
    class: 'recordings',
    usedPercent: 68,
    freeBytes: 1.2 * TB,
    estimatedDays: null,
  },
}

const ok = (told: Extract<SystemRead, { status: 'ok' }>['told']): SystemRead => ({
  status: 'ok',
  told,
})
const BIG = { w: 4, h: 2 }

describe('which view a tile was set to', () => {
  it('is the system one for anything it does not know', () => {
    expect(systemViewOf('cluster')).toBe('cluster')
    expect(systemViewOf('nonsense')).toBe('system')
    expect(systemViewOf(undefined)).toBe('system')
  })
})

describe('the summary of the system', () => {
  const board = systemBoard(ok({ source: 'system', answer: SUMMARY }), 'system', context)

  it('counts six parts, and a part nobody knows is a dash, never a zero', () => {
    expect(board.counters.map(({ key, count }) => `${key} ${count}`)).toEqual([
      'batteries 7',
      'consumables 4',
      'offline 3',
      'nodesDown 1',
      'updates 2',
      'storage –',
    ])
    expect(board.counters.at(-1)?.tone).toBe('neutral')
  })

  it('says how much of the disk is used where the hub knows it', () => {
    const known = systemBoard(
      ok({
        source: 'system',
        answer: {
          ...SUMMARY,
          storage: { ...part(0, 'fine'), class: 'recordings', usedPercent: 68.4, freeBytes: 1 },
        },
      }),
      'system',
      context,
    )
    expect(known.counters.at(-1)?.count).toBe('68%')
    // Space that is not nearly full is a figure, not a thing put right.
    expect(known.counters.at(-1)?.tone).toBe('info')
  })

  it('a part with none wrong and some silent is a dash', () => {
    const silent = systemBoard(
      ok({
        source: 'system',
        answer: { ...SUMMARY, batteries: { state: 'fine', count: 0, unread: 2, worst: [] } },
      }),
      'system',
      context,
    )
    expect(silent.counters[0]?.count).toBe('–')
  })

  it('small, says how many parts want a look', () => {
    expect(systemFace(board, { w: 2, h: 1 }, say)).toMatchObject({
      form: 'pill',
      line: 'dashboards.system.toSee(5)',
      tone: 'warning',
    })
    expect(systemFace(board, { w: 1, h: 1 }, say).form).toBe('badge')
  })

  it('small, is fine only when every part is known and fine', () => {
    const fine = { ...SUMMARY, storage: { ...SUMMARY.storage, ...part(0, 'fine') } }
    const all = Object.fromEntries(
      (['batteries', 'consumables', 'offline', 'nodesDown', 'updates'] as const).map((key) => [
        key,
        part(0, 'fine'),
      ]),
    )
    const good = systemBoard(
      ok({ source: 'system', answer: { ...fine, ...all } }),
      'system',
      context,
    )
    expect(systemFace(good, { w: 2, h: 1 }, say)).toMatchObject({
      line: 'dashboards.attention.fine',
      tone: 'success',
    })
    const blind = systemBoard(
      ok({ source: 'system', answer: { ...SUMMARY, ...all } }),
      'system',
      context,
    )
    expect(systemFace(blind, { w: 2, h: 1 }, say)).toMatchObject({
      line: 'dashboards.system.notRead',
      tone: 'neutral',
    })
  })
})

describe('the cluster', () => {
  const board = systemBoard(ok({ source: 'cluster', answer: CLUSTER }), 'cluster', context)

  it('counts the nodes that are on among all of them', () => {
    expect(board.count).toBe('dashboards.system.of(3,4)')
    expect(board.tone).toBe('danger')
    expect(board.line).toBe('dashboards.system.on(3,4)')
  })

  it('draws the processor and the memory of a node, a dash for the one it has no measure of', () => {
    const [hub, study, cellar] = board.rows
    expect(hub?.bars).toEqual([
      { percent: 34, text: '34%', tone: 'info' },
      { percent: 61, text: '61%', tone: 'info' },
    ])
    expect(study?.bars[0]).toEqual({ percent: 86, text: '86%', tone: 'warning' })
    expect(cellar?.bars[1]).toEqual({ percent: null, text: '–', tone: 'neutral' })
  })

  it('says a node is off and for how long, with no bars', () => {
    expect(board.rows[3]).toMatchObject({
      name: 'Garage',
      bars: [],
      value: 'dashboards.system.offSince(dashboards.attention.hours(5))',
      tone: 'danger',
    })
  })

  it('draws the rows that fit and says how many are left out', () => {
    const six = { ...board, rows: [...board.rows, ...board.rows].slice(0, 6), total: 6 }
    const face = systemFace(six, { w: 2, h: 2 }, say)
    expect(face).toMatchObject({ form: 'board', wide: false })
    if (face.form !== 'board') return
    // Six lines: the title, what the bars measure, and four nodes. The title says how many there are.
    expect(face.board.rows.map((row) => row.name)).toEqual(['Hub', 'Study', 'Cellar', 'Garage'])
    expect(face.board.note).toBeNull()
    expect(face.board.count).toBe('dashboards.system.ofShort(3,4)')
    const whole = systemFace(board, BIG, say)
    expect(whole).toMatchObject({ form: 'board', wide: true })
    expect(whole.form === 'board' && whole.board.rows.length).toBe(4)
    expect(whole.form === 'board' && whole.board.note).toBeNull()
  })

  it('nodes the hub could not read are a dash', () => {
    const unread = systemBoard(
      ok({ source: 'cluster', answer: { ...CLUSTER, nodes: { state: 'unread' } } }),
      'cluster',
      context,
    )
    expect(unread).toMatchObject({
      count: '–',
      tone: 'neutral',
      rows: [],
      message: 'dashboards.system.notRead',
    })
  })
})

describe('the recordings', () => {
  const board = systemBoard(ok({ source: 'recordings', answer: RECORDINGS }), 'recordings', context)

  it('counts the cameras that record, and says of each what it keeps', () => {
    expect(board.count).toBe('dashboards.system.of(7,8)')
    expect(board.tone).toBe('warning')
    expect(board.rows.map(({ name, aside, value }) => [name, aside, value])).toEqual([
      ['Garden', 'dashboards.system.stoppedSince(dashboards.attention.hours(2))', null],
      ['Entrance', null, 'dashboards.system.days(14)'],
      ['Gate', null, 'dashboards.system.days(1)'],
      ['Yard', null, '–'],
    ])
    expect(board.rows[0]?.deviceId).toBe(1)
    // Six lines: the title, the disk and four cameras. The title says how many there are.
    const face = systemFace(board, BIG, say)
    expect(face.form === 'board' && face.board.rows.length).toBe(4)
    expect(face.form === 'board' && face.board.note).toBeNull()
    const some = systemFace({ ...board, note: 'two silent' }, BIG, say)
    expect(some.form === 'board' && some.board.rows.length).toBe(3)
    expect(some.form === 'board' && some.board.note).toBe('two silent')
  })

  it('says what is left on the disk', () => {
    expect(board.foot).toEqual({
      text: 'dashboards.system.left(1.2 TB)',
      bar: { percent: 68, text: '68%', tone: 'info' },
    })
  })

  it('a disk nobody read is said so, with no bar at zero', () => {
    const blind = systemBoard(
      ok({ source: 'recordings', answer: { ...RECORDINGS, storage: { state: 'unread' } } }),
      'recordings',
      context,
    )
    expect(blind.foot).toEqual({ text: 'dashboards.system.diskNotRead', bar: null })
  })
})

describe('the storage', () => {
  const board = systemBoard(ok({ source: 'recordings', answer: RECORDINGS }), 'storage', context)

  it('draws each class with how full it is, a dash for the one not measured', () => {
    expect(board.count).toBe('68%')
    expect(board.line).toBe('dashboards.system.used(68)')
    expect(board.rows.map(({ name, bars }) => [name, bars[0]?.text])).toEqual([
      ['Footage', '68%'],
      ['Events', '–'],
    ])
    expect(board.foot?.text).toBe('dashboards.system.left(1.2 TB)')
  })

  const storageOf = (states: readonly ('fine' | 'attention' | 'unknown')[]) => {
    if (RECORDINGS.status !== 'ok' || RECORDINGS.storage.state !== 'read') throw new Error('unread')
    const [first, second] = RECORDINGS.storage.classes
    if (first === undefined || second === undefined) throw new Error('no class')
    const classes = [
      { ...first, state: states[0] ?? 'fine' },
      { ...second, state: states[1] ?? 'unknown' },
    ]
    return systemBoard(
      ok({
        source: 'recordings',
        answer: { ...RECORDINGS, storage: { ...RECORDINGS.storage, classes } },
      }),
      'storage',
      context,
    )
  }

  it('is calm, with its own icon, while the hub does not call its location nearly full', () => {
    for (const size of [
      { w: 1, h: 1 },
      { w: 2, h: 1 },
    ]) {
      expect(systemFace(board, size, say)).toMatchObject({ icon: 'hard-drive', tone: 'info' })
    }
    // Another class nearly full is not the one the figure is of.
    expect(storageOf(['fine', 'attention']).tone).toBe('info')
  })

  it('warns only when the hub calls the location of its figure nearly full', () => {
    const full = storageOf(['attention', 'fine'])
    for (const size of [
      { w: 1, h: 1 },
      { w: 2, h: 1 },
    ]) {
      expect(systemFace(full, size, say)).toMatchObject({ icon: 'hard-drive', tone: 'warning' })
    }
  })

  it('says how many classes do not fit: its title does not count them', () => {
    const [one] = board.rows
    if (one === undefined) throw new Error('no class')
    const many = {
      ...board,
      rows: [1, 2, 3, 4, 5, 6].map((key) => ({ ...one, key: String(key) })),
      total: 6,
    }
    const face = systemFace(many, BIG, say)
    // Six lines: the title, the disk, what is left out, and three classes.
    expect(face.form === 'board' && face.board.rows.length).toBe(3)
    expect(face.form === 'board' && face.board.note).toBe('dashboards.attention.more(3)')
  })
})

describe('when it is not read', () => {
  it('says since when, where it was ever read, and never a number', () => {
    const failed = systemBoard({ status: 'failed', since: 77 }, 'cluster', context)
    expect(failed).toMatchObject({
      count: '–',
      tone: 'neutral',
      rows: [],
      message: 'dashboards.system.notReadSince(at77)',
      line: 'dashboards.system.notRead',
    })
    expect(systemBoard({ status: 'failed', since: null }, 'system', context)).toMatchObject({
      counters: [],
      message: 'dashboards.system.notRead',
    })
    expect(systemBoard({ status: 'pending' }, 'system', context).message).toBe(
      'dashboards.attention.reading',
    )
  })

  it('is words alone for a person who is no administrator, at every size', () => {
    for (const read of [
      { status: 'refused' },
      ok({ source: 'system', answer: { status: 'refused', reason: 'not-admin' } }),
    ] satisfies SystemRead[]) {
      const board = systemBoard(read, 'system', context)
      for (const size of [{ w: 2, h: 1 }, BIG]) {
        expect(systemFace(board, size, say)).toEqual({
          form: 'words',
          text: 'dashboards.system.adminOnly',
        })
      }
      expect(systemFace(board, { w: 1, h: 1 }, say)).toEqual({
        form: 'words',
        text: 'dashboards.system.adminOnlyShort',
      })
    }
  })

  it('an answer of another view than the tile shows is not read', () => {
    const other = systemBoard(ok({ source: 'cluster', answer: CLUSTER }), 'system', context)
    expect(other.message).toBe('dashboards.system.notRead')
  })
})
