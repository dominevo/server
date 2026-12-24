/** What each alarm message draws (planning#1550), read back from the judged content. */
import {
  type IScopedLogger,
  type JudgedNotificationContent,
  type LogExtras,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcRuleFireRef } from '../../rule-engine.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { alarmContentOf } from '../alarm-content.js'
import type { NcAlarmModeCoverage } from '../alarm-mode-coverage.js'
import type { NcAlarmTransition, NcAlarmTransitionKind } from '../alarm-transitions.js'

const PANEL_ID = 9

interface Warning {
  readonly message: string
  readonly extras: LogExtras | undefined
}

function recordingLogger(warnings: Warning[]): IScopedLogger {
  return {
    ...makeSilentLogger(),
    warn: (message, extras) => {
      warnings.push({ message, extras })
    },
  }
}

const ARMED: NcAlarmTransition = {
  kind: 'alarm-armed',
  state: 'armed_away',
  previous: 'arming',
  mode: 'away',
  at: 0,
}

function coverage(overrides: Partial<NcAlarmModeCoverage> = {}): NcAlarmModeCoverage {
  return {
    mode: 'away',
    ruleCount: 1,
    allDevices: false,
    allDevicesExcept: [],
    deviceIds: [],
    skippedDevices: [],
    ...overrides,
  }
}

interface DrawInput {
  readonly transition?: NcAlarmTransition
  readonly coverage?: NcAlarmModeCoverage
  readonly bypassed?: readonly number[]
  readonly language?: 'en' | 'it'
  readonly name?: (deviceId: number) => string
  readonly warnings?: Warning[]
}

function draw(input: DrawInput = {}): JudgedNotificationContent | undefined {
  return alarmContentOf(recordingLogger(input.warnings ?? []), PANEL_ID, {
    transition: input.transition ?? ARMED,
    coverage: () => input.coverage ?? coverage(),
    bypassed: () => input.bypassed ?? [],
    name: input.name ?? ((deviceId) => `Device ${deviceId}`),
    texts: new NcTextCatalog({ language: input.language ?? 'en' }),
    timeZone: 'UTC',
  })
}

/** `name | dot | note` per row of a section, and its heading. */
function section(content: JudgedNotificationContent | undefined, head: string): readonly string[] {
  const record = content?.data.records[head]
  const rows = content?.data.collections[`${head}.items`]
  if (record === undefined || rows === undefined) return []
  return [
    `${String(record['title']?.v)} ${String(record['count']?.v)}`,
    ...rows.map(
      (row) => `${String(row['name']?.v)} | ${String(row['dot']?.v)} | ${String(row['note']?.v)}`,
    ),
  ]
}

function sentence(content: JudgedNotificationContent | undefined): unknown {
  return content?.data.records['coverage']?.['text']?.v
}

function lists(content: JudgedNotificationContent | undefined): readonly unknown[] {
  const tree = content?.tree
  if (tree === undefined || tree.kind !== 'column') return []
  return tree.children.flatMap((node) =>
    node.kind === 'list' ? [{ of: node.of, limit: node.limit, paged: node.paged }] : [],
  )
}

function fire(overrides: Partial<NcRuleFireRef>): NcRuleFireRef {
  return {
    ruleId: 'r',
    ruleName: 'Rule',
    deviceId: 1,
    recordId: 'rec',
    timestamp: Date.UTC(2026, 0, 1, 22, 4),
    ...overrides,
  }
}

describe('a refused arm', () => {
  const refused: NcAlarmTransition = {
    kind: 'alarm-arm-refused',
    state: 'disarmed',
    previous: 'disarmed',
    mode: 'away',
    at: 0,
    blocking: [
      { deviceId: 1, name: 'Window A', state: 'open' },
      { deviceId: 2, name: 'Lock B', state: 'unlocked' },
      { deviceId: 3, name: 'Thing C', state: 'no-such-word' },
    ],
  }

  it('lists what is open, six to a page', () => {
    const content = draw({ transition: refused })
    expect(section(content, 'open')).toEqual([
      'Open 3',
      'Window A | warning | open',
      'Lock B | warning | unlocked',
      'Thing C | warning | open',
    ])
    expect(lists(content)).toEqual([{ of: 'open.items', limit: 6, paged: true }])
  })
})

describe('arming and armed', () => {
  it.each(['alarm-arming', 'alarm-armed'] as const)('%s: skipped with why, then active', (kind) => {
    const content = draw({
      transition: { ...ARMED, kind },
      bypassed: [1],
      coverage: coverage({
        deviceIds: [1, 2, 3, 4, 5, 6],
        skippedDevices: [
          // Also bypassed: named once, for the reason the operator confirmed.
          { deviceId: 1, reason: 'muted' },
          { deviceId: 2, reason: 'muted' },
          { deviceId: 3, reason: 'offline' },
          { deviceId: 4, reason: 'detection-off' },
        ],
      }),
    })
    expect(section(content, 'skipped')).toEqual([
      'Skipped 4',
      'Device 1 | warning | was open',
      'Device 2 | muted | muted',
      'Device 3 | muted | offline',
      'Device 4 | muted | detection off',
    ])
    expect(section(content, 'active')).toEqual([
      'Active 2',
      'Device 5 | success | ',
      'Device 6 | success | ',
    ])
    expect(sentence(content)).toBeUndefined()
    expect(lists(content)).toEqual([
      { of: 'skipped.items', limit: 4, paged: true },
      { of: 'active.items', limit: 4, paged: true },
    ])
  })

  it('every device: a sentence, with no list and no count', () => {
    // The ids the scoped rules name are a subset of "every device", never the answer.
    const content = draw({ coverage: coverage({ allDevices: true, deviceIds: [5] }) })
    expect(sentence(content)).toBe('Active: all devices')
    expect(lists(content)).toEqual([])
  })

  it('every device but some: the excluded are listed, the rest is a sentence', () => {
    const content = draw({ coverage: coverage({ allDevices: true, allDevicesExcept: [7] }) })
    expect(section(content, 'skipped')).toEqual([
      'Skipped 1',
      'Device 7 | muted | excluded by the rules',
    ])
    expect(sentence(content)).toBe('Active: all other devices')
  })

  it('every device with one bypassed never says all of them are active', () => {
    const content = draw({ bypassed: [7], coverage: coverage({ allDevices: true }) })
    expect(section(content, 'skipped')).toEqual(['Skipped 1', 'Device 7 | warning | was open'])
    expect(sentence(content)).toBe('Active: all other devices')
  })

  it('a mode no rule uses, and one whose rules exclude all they name, say so', () => {
    expect(sentence(draw({ coverage: coverage({ ruleCount: 0 }) }))).toBe(
      'Active: none — no rule uses this mode',
    )
    expect(sentence(draw())).toBe('Active: none — the rules exclude every device they name')
  })

  it('all skipped: the list, and that nothing is active', () => {
    const content = draw({
      coverage: coverage({ deviceIds: [1], skippedDevices: [{ deviceId: 1, reason: 'offline' }] }),
    })
    expect(section(content, 'skipped')).toHaveLength(2)
    expect(section(content, 'active')).toEqual([])
    expect(sentence(content)).toBe('Active: none')
  })
})

describe('an incident', () => {
  const incident = (kind: NcAlarmTransitionKind): NcAlarmTransition => ({
    kind,
    state: kind === 'alarm-pending' ? 'pending' : 'triggered',
    previous: 'armed_away',
    at: 0,
    source: fire({ deviceId: 1, sourceDeviceId: 5 }),
  })

  it('an entry delay names what started it, by its sensor, and when', () => {
    expect(section(draw({ transition: incident('alarm-pending') }), 'incident')).toEqual([
      'Started by 1',
      expect.stringMatching(/^Device 5 \| danger \| (22|10):04/),
    ])
  })

  it('a triggered alarm lists the source, then what followed', () => {
    const content = draw({
      transition: {
        ...incident('alarm-triggered'),
        followers: [fire({ deviceId: 2, timestamp: Date.UTC(2026, 0, 1, 22, 5) })],
      },
    })
    expect(section(content, 'incident')).toEqual([
      'Triggered by 2',
      expect.stringMatching(/^Device 5 \| danger \| (22|10):04/),
      expect.stringMatching(/^Device 2 \| danger \| (22|10):05/),
    ])
    expect(lists(content)).toEqual([{ of: 'incident.items', limit: 6, paged: true }])
  })

  it('a trigger pressed by hand has nothing to list', () => {
    const { source: _source, ...byHand } = incident('alarm-triggered')
    expect(draw({ transition: byHand })).toBeUndefined()
  })
})

describe('messages that draw nothing', () => {
  it.each([
    'alarm-disarmed',
    'alarm-rearmed',
    'alarm-sensor-bypass',
    'alarm-check-failed',
  ] as const)('%s', (kind) => {
    const warnings: Warning[] = []
    expect(
      draw({
        transition: { ...ARMED, kind, source: fire({}) },
        coverage: coverage({ deviceIds: [1] }),
        warnings,
      }),
    ).toBeUndefined()
    expect(warnings).toEqual([])
  })
})

describe('language and refusals', () => {
  it('speaks the hub language', () => {
    const content = draw({
      language: 'it',
      bypassed: [1],
      coverage: coverage({ deviceIds: [1, 2] }),
    })
    expect(section(content, 'skipped')).toEqual(['Saltati 1', 'Device 1 | warning | era aperto'])
    expect(section(content, 'active')[0]).toBe('Attivi 1')
  })

  it('a refused content is no content and a line on the panel', () => {
    const warnings: Warning[] = []
    const deviceIds = Array.from(
      { length: NOTIFICATION_CONTENT_PAGED_MAX_ROWS + 1 },
      (_, i) => i + 1,
    )
    expect(draw({ coverage: coverage({ deviceIds }), warnings })).toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.extras).toMatchObject({
      tags: { deviceId: PANEL_ID },
      meta: { kind: 'alarm-armed', reason: 'too-large' },
    })
  })

  it('a build that throws is no content and a line, never an exception', () => {
    const warnings: Warning[] = []
    const content = draw({
      coverage: coverage({ deviceIds: [1] }),
      name: () => {
        throw new Error('directory gone')
      },
      warnings,
    })
    expect(content).toBeUndefined()
    expect(warnings[0]?.extras).toMatchObject({
      tags: { deviceId: PANEL_ID },
      meta: { reason: 'build-failed', detail: 'directory gone' },
    })
  })
})
