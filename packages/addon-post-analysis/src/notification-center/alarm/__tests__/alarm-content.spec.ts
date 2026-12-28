/** What each alarm message draws (planning#1550), read back from the judged content. */
import {
  type IScopedLogger,
  type JudgedNotificationContent,
  type LogExtras,
  type NotificationContentNode,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcRuleFireRef } from '../../rule-engine.js'
import { NcTextCatalog } from '../../text-catalog.js'
import type { NcDrawnMessage } from '../../drawn-content.js'
import { alarmContentOf } from '../alarm-content.js'
import type { NcAlarmModeCoverage } from '../alarm-mode-coverage.js'
import {
  NC_ALARM_INCIDENT_MAX_FOLLOWERS,
  type NcAlarmTransition,
  type NcAlarmTransitionKind,
} from '../alarm-transitions.js'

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

function drawn(input: DrawInput = {}): NcDrawnMessage | undefined {
  return alarmContentOf(recordingLogger(input.warnings ?? []), PANEL_ID, {
    transition: input.transition ?? ARMED,
    coverage: () => input.coverage ?? coverage(),
    bypassed: () => input.bypassed ?? [],
    name: input.name ?? ((deviceId) => `Device ${deviceId}`),
    texts: new NcTextCatalog({ language: input.language ?? 'en' }),
    timeZone: 'UTC',
  })
}

const draw = (input?: DrawInput): JudgedNotificationContent | undefined => drawn(input)?.content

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

/** What each section holds, in order. */
function sectionNodes(
  content: JudgedNotificationContent | undefined,
): readonly NotificationContentNode[] {
  const tree = content?.tree
  if (tree === undefined || tree.kind !== 'column') return []
  return tree.children.flatMap((node) => (node.kind === 'column' ? node.children : []))
}

function lists(content: JudgedNotificationContent | undefined): readonly unknown[] {
  return sectionNodes(content).flatMap((node) =>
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
      { deviceId: 3, name: 'Lock C', state: 'jammed' },
      { deviceId: 4, name: 'Thing D', state: 'no-such-word' },
    ],
  }

  it('lists what is open, six to a page', () => {
    const content = draw({ transition: refused })
    expect(section(content, 'open')).toEqual([
      'Open 4',
      'Window A | warning | open',
      'Lock B | warning | unlocked',
      'Lock C | warning | jammed',
      'Thing D | warning | open',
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

  it('sets the sections further apart than their rows, under quiet headings', () => {
    const content = draw({ bypassed: [1], coverage: coverage({ deviceIds: [1, 2] }) })
    expect(content?.tree).toMatchObject({
      kind: 'column',
      space: 'xl',
      children: [
        { kind: 'column', space: 'm' },
        { kind: 'column', space: 'm' },
      ],
    })
    const titles = sectionNodes(content).flatMap((node) =>
      node.kind === 'row' ? node.children.slice(0, 1) : [],
    )
    expect(titles).toEqual(
      ['skipped', 'active'].map((head) => ({
        kind: 'text',
        bind: `${head}.title`,
        size: 's',
        ink: 'muted',
        grow: true,
      })),
    )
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

  it('counts devices, not matches: one row per device, at its first time', () => {
    const content = draw({
      transition: {
        ...incident('alarm-triggered'),
        followers: [
          fire({ deviceId: 2, timestamp: Date.UTC(2026, 0, 1, 22, 6) }),
          // The source's own sensor again, and the follower's camera with another subject.
          fire({ deviceId: 1, sourceDeviceId: 5, timestamp: Date.UTC(2026, 0, 1, 22, 7) }),
          fire({ deviceId: 2, timestamp: Date.UTC(2026, 0, 1, 22, 5) }),
        ],
      },
    })
    expect(section(content, 'incident')).toEqual([
      'Triggered by 2',
      expect.stringMatching(/^Device 5 \| danger \| (22|10):04/),
      expect.stringMatching(/^Device 2 \| danger \| (22|10):05/),
    ])
  })

  it.each([
    [NC_ALARM_INCIDENT_MAX_FOLLOWERS, `${NC_ALARM_INCIDENT_MAX_FOLLOWERS + 1}+`],
    [NC_ALARM_INCIDENT_MAX_FOLLOWERS - 1, `${NC_ALARM_INCIDENT_MAX_FOLLOWERS}`],
  ])('with %i followers the count reads %s', (count, shown) => {
    const followers = Array.from({ length: count }, (_, i) => fire({ deviceId: 100 + i }))
    const content = draw({ transition: { ...incident('alarm-triggered'), followers } })
    expect(section(content, 'incident')[0]).toBe(`Triggered by ${shown}`)
  })

  it('a trigger pressed by hand has nothing to list', () => {
    const { source: _source, ...byHand } = incident('alarm-triggered')
    expect(draw({ transition: byHand })).toBeUndefined()
  })
})

describe('what is said of it while it is closed (planning#1607)', () => {
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i)

  it('three skipped and 34 active: the total, the skipped with why, and how many more', () => {
    const message = drawn({
      bypassed: [1],
      coverage: coverage({
        deviceIds: range(1, 37),
        skippedDevices: [
          { deviceId: 2, reason: 'muted' },
          { deviceId: 3, reason: 'offline' },
        ],
      }),
    })
    expect(message?.closed).toEqual({
      total: 37,
      body: 'Device 1 was open\nDevice 2 muted\nDevice 3 offline\nand 34 more',
    })
  })

  it('a refused arm says what is open, and where Arm anyway is in the drawing alone', () => {
    const blocking = [1, 2].map((id) => ({ deviceId: id, name: `Window ${id}`, state: 'open' }))
    const transition: NcAlarmTransition = {
      kind: 'alarm-arm-refused',
      state: 'disarmed',
      previous: 'disarmed',
      mode: 'away',
      at: 0,
      blocking,
    }
    expect(drawn({ transition })?.closed).toEqual({
      total: 2,
      body: 'Window 1 open\nWindow 2 open',
    })
    const hinted = drawn({ transition: { ...transition, refusalId: 'refusal:1' } })
    // The text of a message with the button tells how to use it: so must its drawing.
    expect(sentence(hinted?.content)).toContain('Arm anyway')
    expect(sentence(draw({ transition }))).toBeUndefined()
  })

  it('a coverage that is a sentence is that sentence, and counts nothing', () => {
    expect(drawn({ coverage: coverage({ allDevices: true }) })?.closed).toEqual({
      total: 0,
      body: 'Active: all devices',
    })
  })

  it.each([
    'alarm-pending',
    'alarm-triggered',
  ] as const)('%s keeps its own sentence: it says more than the rows', (kind) => {
    const transition: NcAlarmTransition = { ...ARMED, kind, source: fire({}) }
    expect(drawn({ transition })?.content).toBeDefined()
    expect(drawn({ transition })).not.toHaveProperty('closed')
  })

  it('a name the phone would cut keeps its text, with the drawing under it', () => {
    const armed = coverage({ deviceIds: [1, 2] })
    expect(drawn({ coverage: armed })?.closed).toBeDefined()
    const long = drawn({
      coverage: armed,
      name: (id) => `${'Garden gate contact '.repeat(12)}${id}`,
    })
    expect(long?.content).toBeDefined()
    expect(long).not.toHaveProperty('closed')
    expect(long?.besideBody).toBe(true)
  })

  it('a list too long to draw keeps its text: its names are nowhere else', () => {
    const over = NOTIFICATION_CONTENT_PAGED_MAX_ROWS + 1
    expect(drawn({ coverage: coverage({ deviceIds: range(1, over) }) })).not.toHaveProperty(
      'closed',
    )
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

  it('a section over the row limit keeps its heading and count, and the other its rows', () => {
    const warnings: Warning[] = []
    const over = NOTIFICATION_CONTENT_PAGED_MAX_ROWS + 1
    const deviceIds = Array.from({ length: over }, (_, i) => i + 1)
    const content = draw({ bypassed: [900], coverage: coverage({ deviceIds }), warnings })
    expect(section(content, 'skipped')).toEqual(['Skipped 1', 'Device 900 | warning | was open'])
    expect(content?.data.records['active']?.['count']?.v).toBe(`${over}`)
    expect(content?.data.collections['active.items']).toBeUndefined()
    expect(lists(content)).toEqual([{ of: 'skipped.items', limit: 6, paged: true }])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.extras).toMatchObject({
      tags: { deviceId: PANEL_ID },
      meta: { kind: 'alarm-armed', section: 'active', rows: over },
    })
  })

  it('a refused content is no content and a line on the panel', () => {
    const warnings: Warning[] = []
    const deviceIds = Array.from({ length: NOTIFICATION_CONTENT_PAGED_MAX_ROWS }, (_, i) => i + 1)
    const name = (deviceId: number): string => `${deviceId} ${'n'.repeat(400)}`
    expect(draw({ coverage: coverage({ deviceIds }), name, warnings })).toBeUndefined()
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

describe('what does not answer (D1311)', () => {
  const FRONT_LOCK = {
    deviceId: 2,
    name: 'Front lock',
    state: 'locked',
    lastSeenAt: Date.UTC(2026, 0, 1, 18, 10),
    cap: 'lock-control' as const,
  }
  const at = Date.UTC(2026, 0, 1, 20, 0)

  it('is drawn first on an arm, and in no other section', () => {
    const content = draw({
      transition: { ...ARMED, at, notAnswering: [FRONT_LOCK] },
      coverage: coverage({
        deviceIds: [1, 2],
        skippedDevices: [{ deviceId: 2, reason: 'offline' }],
      }),
    })
    expect(section(content, 'silent')).toEqual([
      'Not answering 1',
      expect.stringMatching(/^Front lock \| .+ \| locked · 06:10 PM$/),
    ])
    expect(section(content, 'skipped')).toEqual([])
    expect(section(content, 'active')[0]).toBe('Active 1')
  })

  it.each([
    ['muted', { skippedDevices: [{ deviceId: 2, reason: 'muted' as const }] }],
    ['unknown to the coverage', {}],
  ])('one that is %s is under no other heading either', (_name, overrides) => {
    const content = draw({
      transition: { ...ARMED, at, notAnswering: [FRONT_LOCK] },
      coverage: coverage({ deviceIds: [1, 2], ...overrides }),
    })
    expect(section(content, 'silent')[0]).toBe('Not answering 1')
    expect(section(content, 'skipped')).toEqual([])
    expect(section(content, 'active')).toEqual(['Active 1', expect.stringContaining('Device 1')])
  })

  it('when nothing else is covered, no rule is blamed for it', () => {
    const drawing = JSON.stringify(
      draw({
        transition: { ...ARMED, at, notAnswering: [FRONT_LOCK] },
        coverage: coverage({ deviceIds: [2] }),
      }),
    )
    expect(drawing).toContain('Active: none')
    expect(drawing).not.toContain('the rules exclude')
  })

  it('without a time or a state says what is known', () => {
    const content = draw({
      transition: {
        ...ARMED,
        at,
        notAnswering: [
          { ...FRONT_LOCK, lastSeenAt: null },
          { ...FRONT_LOCK, deviceId: 3, name: 'Hall', state: null },
        ],
      },
    })
    const rows = section(content, 'silent')
    expect(rows[1]).toMatch(/ \| locked$/)
    expect(rows[2]).toMatch(/ \| state not known$/)
  })

  it('is drawn under what is open in a refusal', () => {
    const content = draw({
      transition: {
        kind: 'alarm-arm-refused',
        state: 'disarmed',
        previous: 'disarmed',
        mode: 'away',
        at,
        refusalId: 'r1',
        blocking: [{ deviceId: 1, name: 'Hall window', state: 'open' }],
        notAnswering: [FRONT_LOCK],
      },
    })
    expect(section(content, 'open')[0]).toBe('Open 1')
    expect(section(content, 'silent')[0]).toBe('Not answering 1')
  })
})
