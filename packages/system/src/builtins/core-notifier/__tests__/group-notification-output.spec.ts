import {
  type AlarmState,
  type IScopedLogger,
  type Notification,
  type NotificationTargetRef,
  type SendResult,
  type SiteModesReading,
  type Target,
  type TargetKindCaps,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { DEFAULT_UDS_REQUEST_TIMEOUT_MS } from '../../../kernel/transport/socket-channel.js'
import { GROUP_CAPS } from '../group-descriptor.js'
import {
  createGroupNotificationOutputProvider,
  GROUP_ANSWER_MARGIN_MS,
  GROUP_MEMBER_BOUND_MS,
  type MemberKindCaps,
} from '../group-notification-output.js'
import { MemberLedger } from '../member-ledger.js'

interface LogLine {
  readonly level: string
  readonly message: string
  readonly tags: Record<string, unknown> | undefined
  readonly meta: Record<string, unknown> | undefined
}

function recordingLogger(lines: LogLine[]): IScopedLogger {
  const note =
    (level: string) =>
    (
      message: string,
      options?: {
        tags?: Record<string, unknown>
        meta?: Record<string, unknown>
      },
    ) => {
      lines.push({ level, message, tags: options?.tags, meta: options?.meta })
    }
  const logger: IScopedLogger = {
    debug: note('debug'),
    info: note('info'),
    warn: note('warn'),
    error: note('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const NOTIFICATION: Notification = {
  title: 'Door',
  body: 'Front door opened',
  format: 'text',
  priority: 3,
  eventId: 'evt-1',
  attachments: [{ mediaType: 'image', url: '/a.jpg' }],
}

function ref(
  id: string,
  kind: string,
  over: Partial<NotificationTargetRef> = {},
): NotificationTargetRef {
  return {
    id,
    name: id,
    kind,
    addonId: `addon-${kind}`,
    enabled: true,
    ...over,
  }
}

function group(members: readonly Record<string, unknown>[]): Target {
  return {
    id: 'g1',
    name: 'G',
    kind: 'group',
    addonId: 'core-notifier',
    enabled: true,
    config: { members },
  }
}

interface BuildOptions {
  readonly unreadable?: readonly { addonId: string; error: string }[]
  readonly listMemberKinds?: () => Promise<readonly MemberKindCaps[]>
  readonly memberBoundMs?: number
}

interface Rig {
  readonly sent: {
    addonId: string
    targetId: string
    notification: Notification
  }[]
  readonly lines: LogLine[]
  readonly failing: Set<string>
  /** Failing members whose push certainly never left (a refused connection). */
  readonly neverLeft: Set<string>
  /** A member whose send waits for this promise before answering. */
  readonly gates: Map<string, Promise<void>>
  readonly alarm: { state: AlarmState | null }
  readonly modes: { value: SiteModesReading | null }
  readonly clock: { now: number }
  readonly build: (
    targets: readonly NotificationTargetRef[],
    groups?: readonly Target[],
    kinds?: readonly MemberKindCaps[],
    options?: BuildOptions,
  ) => ReturnType<typeof createGroupNotificationOutputProvider>
}

function rig(): Rig {
  const sent: Rig['sent'] = []
  const lines: LogLine[] = []
  const failing = new Set<string>()
  const neverLeft = new Set<string>()
  const gates = new Map<string, Promise<void>>()
  const alarm: { state: AlarmState | null } = { state: 'armed_away' }
  const modes: { value: SiteModesReading | null } = { value: null }
  const clock = { now: Date.UTC(2026, 10, 20, 12, 0) }
  const ledger = new MemberLedger({ now: () => clock.now })
  const build: Rig['build'] = (targets, groups = [], kinds = [], options = {}) =>
    createGroupNotificationOutputProvider({
      store: {
        list: async () => [...groups],
        getById: async (id: string) => groups.find((g) => g.id === id) ?? null,
      },
      listTargets: async () => ({
        targets,
        unreadable: options.unreadable ?? [],
      }),
      listMemberKinds: options.listMemberKinds ?? (async () => kinds),
      sendToMember: async (input): Promise<SendResult> => {
        sent.push(input)
        await gates.get(input.targetId)
        if (neverLeft.has(input.targetId)) {
          return { success: false, error: 'refused', neverLeft: true }
        }
        return failing.has(input.targetId) ? { success: false, error: 'boom' } : { success: true }
      },
      readAlarmState: async () => alarm.state,
      readSiteModes: async () => {
        if (modes.value === null) throw new Error('site-modes not answering')
        return modes.value
      },
      ledger,
      now: () => clock.now,
      logger: recordingLogger(lines),
      ...(options.memberBoundMs !== undefined ? { memberBoundMs: options.memberBoundMs } : {}),
    })
  return { sent, lines, failing, neverLeft, gates, alarm, modes, clock, build }
}

describe('group send', () => {
  it('fans out one send per member, addressed to the member provider, each shaped by its policy', async () => {
    const r = rig()
    const g = group([
      { targetId: 'alexa', fields: ['title'] },
      { targetId: 'zentik', templates: { body: 'B: {{body}}' } },
    ])
    const { provider } = r.build([ref('alexa', 'alexa'), ref('zentik', 'zentik')], [g])
    const result = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(result.success).toBe(true)
    expect(r.sent.map((s) => [s.addonId, s.targetId])).toEqual([
      ['addon-alexa', 'alexa'],
      ['addon-zentik', 'zentik'],
    ])
    expect(r.sent[0]?.notification.body).toBe('')
    expect(r.sent[0]?.notification.attachments).toBeUndefined()
    expect(r.sent[1]?.notification.body).toBe('B: Front door opened')
  })

  it('refuses a nested group at send and logs the reason with the group tag', async () => {
    const r = rig()
    const { provider, deliver } = r.build(
      [ref('inner', 'group'), ref('a', 'ntfy')],
      [group([{ targetId: 'inner' }, { targetId: 'a' }])],
    )
    const report = await deliver(group([{ targetId: 'inner' }, { targetId: 'a' }]), NOTIFICATION)
    expect(report.outcomes).toEqual([
      { targetId: 'inner', status: 'skipped', reason: 'nested-group' },
      { targetId: 'a', status: 'sent' },
    ])
    expect(r.sent.map((s) => s.targetId)).toEqual(['a'])
    const line = r.lines.find((l) => l.meta?.['reason'] === 'nested-group')
    expect(line?.tags).toEqual({ groupId: 'g1' })
    expect(provider).toBeDefined()
  })

  it('a second send of the same notification re-sends only the members that failed', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }, { targetId: 'b' }])
    const { provider } = r.build([ref('a', 'ntfy'), ref('b', 'telegram')], [g])
    r.failing.add('b')
    const first = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    // 'a' got it, so the row is sent; the failure of 'b' stays in the per-member outcomes.
    expect(first.success).toBe(true)
    expect(first.members).toContainEqual({ targetId: 'b', status: 'failed', error: 'boom' })
    r.failing.delete('b')
    r.sent.length = 0
    const retry = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(retry.success).toBe(true)
    expect(r.sent.map((s) => s.targetId)).toEqual(['b'])
  })

  it('throttles a member to one delivery per window', async () => {
    const r = rig()
    const g = group([{ targetId: 'a', throttleSec: 60 }])
    const { provider } = r.build([ref('a', 'ntfy')], [g])
    await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, eventId: 'e1' },
    })
    await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, eventId: 'e2' },
    })
    expect(r.sent).toHaveLength(1)
    r.clock.now += 61_000
    await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, eventId: 'e3' },
    })
    expect(r.sent).toHaveLength(2)
  })

  it('an alarm member sends only while the panel is in its states, and names an unreadable panel', async () => {
    const r = rig()
    const member = {
      targetId: 'a',
      when: { kind: 'alarm', deviceId: 9, states: ['armed_away'] },
    }
    const { deliver } = r.build([ref('a', 'ntfy')], [])
    expect((await deliver(group([member]), NOTIFICATION)).outcomes[0]?.status).toBe('sent')
    r.alarm.state = 'disarmed'
    expect(
      (await deliver(group([member]), { ...NOTIFICATION, eventId: 'e2' })).outcomes[0],
    ).toEqual({ targetId: 'a', status: 'skipped', reason: 'alarm-state' })
    r.alarm.state = null
    expect(
      (await deliver(group([member]), { ...NOTIFICATION, eventId: 'e3' })).outcomes[0],
    ).toEqual({ targetId: 'a', status: 'skipped', reason: 'alarm-unreadable' })
  })

  it('a missing member on a COMPLETE read is skipped as unknown-target, logged with the group tag', async () => {
    const r = rig()
    const { deliver, provider } = r.build([], [group([{ targetId: 'gone' }])])
    const report = await deliver(group([{ targetId: 'gone' }]), NOTIFICATION)
    expect(report.outcomes).toEqual([
      { targetId: 'gone', status: 'skipped', reason: 'unknown-target' },
    ])
    expect(r.sent).toEqual([])
    const line = r.lines.find((l) => l.meta?.['reason'] === 'unknown-target')
    expect(line?.level).toBe('warn')
    expect(line?.tags).toEqual({ groupId: 'g1' })
    const sent = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(sent.success).toBe(true)
  })

  it('a missing member on a PARTIAL read FAILS so the outbox retries (D49)', async () => {
    const r = rig()
    const g = group([{ targetId: 'gone' }])
    const { provider } = r.build([], [g], [], {
      unreadable: [{ addonId: 'addon-telegram', error: 'timeout' }],
    })
    const result = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(result.success).toBe(false)
    expect(result.error).toContain('addon-telegram')
    expect(r.sent).toEqual([])
  })

  it('a member on a complete read after a partial one is delivered normally', async () => {
    const r = rig()
    const { deliver } = r.build([ref('a', 'ntfy')], [], [], {
      unreadable: [{ addonId: 'addon-telegram', error: 'timeout' }],
    })
    const report = await deliver(group([{ targetId: 'a' }]), NOTIFICATION)
    expect(report.outcomes[0]?.status).toBe('sent')
  })

  it('a schedule member sends inside its window and is skipped outside it', async () => {
    const r = rig()
    // 2026-11-20 is a Friday (day 5); the clock is 12:00 UTC = minute 720.
    const inside = {
      targetId: 'a',
      when: {
        kind: 'schedule',
        schedule: {
          timezone: 'UTC',
          windows: [{ days: [5], startMinute: 600, endMinute: 780 }],
        },
      },
    }
    const outside = {
      targetId: 'a',
      when: {
        kind: 'schedule',
        schedule: {
          timezone: 'UTC',
          windows: [{ days: [5], startMinute: 0, endMinute: 60 }],
        },
      },
    }
    const { deliver } = r.build([ref('a', 'ntfy')], [])
    expect((await deliver(group([inside]), NOTIFICATION)).outcomes[0]?.status).toBe('sent')
    expect(
      (await deliver(group([outside]), { ...NOTIFICATION, eventId: 'e2' })).outcomes[0],
    ).toEqual({
      targetId: 'a',
      status: 'skipped',
      reason: 'schedule-inactive',
    })
  })

  it('a schedule member naming a season or holiday is gated on the site modes (planning#1137)', async () => {
    const r = rig()
    const winterOnly = {
      targetId: 'a',
      when: {
        kind: 'schedule',
        schedule: {
          timezone: 'UTC',
          windows: [{ days: [5], startMinute: 600, endMinute: 780 }],
          modes: { season: 'winter' },
        },
      },
    }
    const { deliver } = r.build([ref('a', 'ntfy')], [])
    r.modes.value = { season: 'winter', holiday: false, nextChangeAtMs: null }
    expect((await deliver(group([winterOnly]), NOTIFICATION)).outcomes[0]?.status).toBe('sent')
    r.modes.value = { season: 'summer', holiday: false, nextChangeAtMs: null }
    expect(
      (await deliver(group([winterOnly]), { ...NOTIFICATION, eventId: 'e2' })).outcomes[0],
    ).toEqual({
      targetId: 'a',
      status: 'skipped',
      reason: 'schedule-inactive',
    })
    // an unanswered reading is not a match, and the line says why
    r.modes.value = null
    expect(
      (await deliver(group([winterOnly]), { ...NOTIFICATION, eventId: 'e3' })).outcomes[0],
    ).toEqual({
      targetId: 'a',
      status: 'skipped',
      reason: 'schedule-inactive',
    })
    expect(r.lines.some((l) => l.message.includes('site modes are unreadable'))).toBe(true)
  })

  it('tags every log line of a device notification with the group and the device', async () => {
    const r = rig()
    const { deliver } = r.build([ref('inner', 'group')], [])
    await deliver(group([{ targetId: 'inner' }]), {
      ...NOTIFICATION,
      deviceId: 42,
    })
    const line = r.lines.find((l) => l.meta?.['reason'] === 'nested-group')
    expect(line?.tags).toEqual({ groupId: 'g1', deviceId: 42 })
  })

  it('two rules on the same event are not deduplicated against each other', async () => {
    const r = rig()
    const { deliver } = r.build([ref('a', 'ntfy')], [])
    const g = group([{ targetId: 'a' }])
    const one = { ...NOTIFICATION, metadata: { ruleId: 'r1' } }
    const two = { ...NOTIFICATION, metadata: { ruleId: 'r2' } }
    await deliver(g, one)
    await deliver(g, two)
    expect(r.sent).toHaveLength(2)
    await deliver(g, one)
    expect(r.sent).toHaveLength(2)
  })

  it('without an event id or tag a retry is recognised by its content', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }, { targetId: 'b' }])
    const { provider } = r.build([ref('a', 'ntfy'), ref('b', 'telegram')], [g])
    const bare: Notification = {
      body: 'Motion',
      title: 'Cam',
      format: 'text',
      priority: 3,
      deviceId: 5,
    }
    r.failing.add('b')
    await provider.send({ targetId: 'g1', notification: bare })
    r.failing.delete('b')
    r.sent.length = 0
    await provider.send({ targetId: 'g1', notification: bare })
    expect(r.sent.map((x) => x.targetId)).toEqual(['b'])
    r.sent.length = 0
    await provider.send({
      targetId: 'g1',
      notification: { ...bare, deviceId: 6 },
    })
    expect(r.sent.map((x) => x.targetId)).toEqual(['a', 'b'])
  })

  it('each member gets its OWN kind caps, not the union', async () => {
    const r = rig()
    const small: TargetKindCaps = {
      text: { title: true, body: true },
      attachments: { mediaTypes: [], mode: 'url', max: 0 },
      actions: 0,
      levels: [],
      format: ['text'],
      clickUrl: false,
      sound: false,
      ttl: false,
      bodyMaxLen: 5,
    }
    const big: TargetKindCaps = {
      ...small,
      attachments: { mediaTypes: ['image'], mode: 'url', max: 1 },
      bodyMaxLen: 500,
    }
    const g = group([{ targetId: 'sm' }, { targetId: 'bg' }])
    const { deliver } = r.build(
      [ref('sm', 'small'), ref('bg', 'big')],
      [g],
      [
        { kind: 'small', caps: small },
        { kind: 'big', caps: big },
      ],
    )
    await deliver(g, NOTIFICATION)
    const byTarget = new Map(r.sent.map((x) => [x.targetId, x.notification]))
    expect(byTarget.get('sm')?.body).toBe('Front')
    expect(byTarget.get('sm')?.attachments).toBeUndefined()
    expect(byTarget.get('bg')?.body).toBe('Front door opened')
    expect(byTarget.get('bg')?.attachments).toHaveLength(1)
  })
})

describe('group kind caps', () => {
  it('declares static permissive caps and reads no catalogue to answer', async () => {
    const r = rig()
    let reads = 0
    const { provider } = r.build([], [], [], {
      listMemberKinds: async () => {
        reads += 1
        return []
      },
    })
    const [kind] = await provider.listTargetKinds({})
    expect(kind?.kind).toBe('group')
    expect(kind?.caps).toEqual(GROUP_CAPS)
    expect(kind?.caps.attachments.mediaTypes).toEqual([
      'image',
      'video',
      'gif',
      'audio',
      'icon',
      'live-grant',
      'controls-grant',
    ])
    expect(reads).toBe(0)
  })

  it('a failed member-caps read warns and the member is sent unclamped, to degrade on its own', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }])
    const { deliver } = r.build([ref('a', 'ntfy')], [g], [], {
      listMemberKinds: async () => {
        throw new Error('catalogue down')
      },
    })
    const report = await deliver(g, NOTIFICATION)
    expect(report.outcomes[0]?.status).toBe('sent')
    expect(r.sent[0]?.notification.body).toBe('Front door opened')
    const line = r.lines.find((l) => l.message.includes('kind caps could not be read'))
    expect(line?.level).toBe('warn')
    expect(line?.tags).toEqual({ groupId: 'g1' })
  })
})

describe('group per-member outcome and the test press', () => {
  const targets = [ref('ok', 'x'), ref('bad', 'x'), ref('off', 'x', { enabled: false })]
  const members = [{ targetId: 'ok' }, { targetId: 'bad' }, { targetId: 'off' }]

  it('send returns one outcome per member: sent, failed and skipped with its reason', async () => {
    const r = rig()
    r.failing.add('bad')
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    // One member got it, so the row is sent: only an all-failed group is dead (planning#1177).
    expect(result.success).toBe(true)
    expect(result.members).toEqual([
      { targetId: 'ok', status: 'sent' },
      { targetId: 'bad', status: 'failed', error: 'boom' },
      { targetId: 'off', status: 'skipped', reason: 'target-disabled' },
    ])
  })

  it('testTarget returns the same breakdown, and an all-skipped send stays a success', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group([{ targetId: 'off' }])])
    const tested = await provider.testTarget({ targetId: 'g1' })
    expect(tested.members).toEqual([
      { targetId: 'off', status: 'skipped', reason: 'target-disabled' },
    ])
    const sent = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(sent.success).toBe(true)
    expect(sent.members).toEqual([
      { targetId: 'off', status: 'skipped', reason: 'target-disabled' },
    ])
  })

  it('a second test press sends again: a test is not an outbox retry', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group([{ targetId: 'ok' }])])
    await provider.testTarget({ targetId: 'g1' })
    const second = await provider.testTarget({ targetId: 'g1' })
    expect(r.sent).toHaveLength(2)
    expect(second.members).toEqual([{ targetId: 'ok', status: 'sent' }])
  })

  it('a test press neither reads nor writes the delivered-set: a later send still delivers', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group([{ targetId: 'ok' }])])
    await provider.testTarget({ targetId: 'g1', sample: NOTIFICATION })
    const result = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(result.members).toEqual([{ targetId: 'ok', status: 'sent' }])
  })

  it('a test press still honours the throttle and reports it', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group([{ targetId: 'ok', throttleSec: 60 }])])
    await provider.testTarget({ targetId: 'g1' })
    const second = await provider.testTarget({ targetId: 'g1' })
    expect(second.members).toEqual([{ targetId: 'ok', status: 'skipped', reason: 'throttled' }])
  })

  it('send still dedups a retry of the same notification', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group([{ targetId: 'ok' }])])
    await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    const retry = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(r.sent).toHaveLength(1)
    expect(retry.members).toEqual([
      { targetId: 'ok', status: 'skipped', reason: 'already-delivered' },
    ])
  })
})

describe('group escalation', () => {
  const targets = [ref('a', 'x'), ref('b', 'x')]
  const members = [{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }]

  it('the fallback member is not tried when the primary was delivered, and says why', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['a'])
    expect(result.members).toEqual([
      { targetId: 'a', status: 'sent' },
      { targetId: 'b', status: 'skipped', reason: 'escalation-not-needed' },
    ])
    const line = r.lines.find((l) => l.meta?.['reason'] === 'escalation-not-needed')
    expect(line?.tags).toEqual({ groupId: 'g1' })
  })

  it('the fallback member is tried in the same send when the primary fails', async () => {
    const r = rig()
    r.failing.add('a')
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({
      targetId: 'g1',
      notification: NOTIFICATION,
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['a', 'b'])
    expect(result.members?.[1]).toEqual({ targetId: 'b', status: 'sent' })
  })

  it('the fallback member is tried when the primary is skipped (disabled notifier)', async () => {
    const r = rig()
    const { provider } = r.build(
      [ref('a', 'x', { enabled: false }), ref('b', 'x')],
      [group(members)],
    )
    await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(r.sent.map((s) => s.targetId)).toEqual(['b'])
  })

  it('a retry after the primary was delivered does not escalate', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group(members)])
    await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    r.sent.length = 0
    await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(r.sent).toEqual([])
  })

  it('a member stored with a content filter is no longer filtered (planning#1259)', async () => {
    const r = rig()
    const stored = { targetId: 'a', filter: { classes: ['car'] } }
    const { provider } = r.build(targets, [group([stored])])
    const person = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { eventKind: 'detection', className: 'person' } },
    })
    expect(person.members).toEqual([{ targetId: 'a', status: 'sent' }])
  })
})

describe('group delivery is parallel, joined and keyed without the body (planning#1157)', () => {
  function gate(): {
    readonly promise: Promise<void>
    readonly open: () => void
  } {
    let open: () => void = () => undefined
    const promise = new Promise<void>((resolve) => {
      open = resolve
    })
    return { promise, open }
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('a hanging member does not delay a later member; an escalation runs after the others', async () => {
    const r = rig()
    const slow = gate()
    r.gates.set('echo', slow.promise)
    r.failing.add('echo')
    const g = group([
      { targetId: 'echo' },
      { targetId: 'zentik' },
      { targetId: 'fallback', onlyIfUndelivered: ['echo'] },
    ])
    const { deliver } = r.build(
      [ref('echo', 'alexa'), ref('zentik', 'zentik'), ref('fallback', 'ntfy')],
      [g],
    )
    const pending = deliver(g, NOTIFICATION)
    await flush()
    expect(r.sent.map((s) => s.targetId)).toContain('zentik')
    expect(r.sent.map((s) => s.targetId)).not.toContain('fallback')
    slow.open()
    const report = await pending
    expect(report.outcomes.map((o) => [o.targetId, o.status])).toEqual([
      ['echo', 'failed'],
      ['zentik', 'sent'],
      ['fallback', 'sent'],
    ])
  })

  it('a second deliver for a running notification joins the first pass and sends nothing again', async () => {
    const r = rig()
    const slow = gate()
    r.gates.set('a', slow.promise)
    const g = group([{ targetId: 'a' }, { targetId: 'b' }])
    const { deliver } = r.build([ref('a', 'x'), ref('b', 'x')], [g])
    const first = deliver(g, NOTIFICATION)
    await flush()
    const second = deliver(g, NOTIFICATION)
    await flush()
    slow.open()
    const [one, two] = await Promise.all([first, second])
    expect(r.sent.map((s) => s.targetId).sort()).toEqual(['a', 'b'])
    expect(two).toBe(one)
    expect(r.lines.some((l) => l.message === 'joined in-flight group delivery')).toBe(true)
    r.sent.length = 0
    await deliver(g, NOTIFICATION)
    expect(r.sent).toEqual([])
  })

  it('a retry carrying the same delivery id skips the delivered members even with a new body', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }, { targetId: 'b' }])
    const { deliver } = r.build([ref('a', 'x'), ref('b', 'x')], [g])
    const attempt = (body: string): Notification => ({
      ...NOTIFICATION,
      body,
      metadata: { ruleId: 'r1', deliveryId: 'row-1' },
    })
    await deliver(g, attempt('Dishwasher done at 12:00'))
    r.sent.length = 0
    const retry = await deliver(g, attempt('Dishwasher done at 12:01'))
    expect(r.sent).toEqual([])
    expect(retry.outcomes.every((o) => o.status === 'skipped')).toBe(true)
  })

  it('two deliveries of one event and rule under different delivery ids both go out', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }])
    const { deliver } = r.build([ref('a', 'x')], [g])
    const row = (deliveryId: string): Notification => ({
      ...NOTIFICATION,
      metadata: { ruleId: 'alarm', deliveryId },
    })
    await deliver(g, row('row-1'))
    await deliver(g, row('row-2'))
    expect(r.sent.map((s) => s.targetId)).toEqual(['a', 'a'])
  })

  it('without a delivery id the key is still the event, the rule and the body', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }])
    const { deliver } = r.build([ref('a', 'x')], [g])
    await deliver(g, NOTIFICATION)
    await deliver(g, { ...NOTIFICATION, body: 'Another text' })
    expect(r.sent).toHaveLength(2)
    await deliver(g, NOTIFICATION)
    expect(r.sent).toHaveLength(2)
  })

  it('a fallback listed before its primary sees the primary outcome and is not sent', async () => {
    const r = rig()
    const g = group([
      { targetId: 'fallback', onlyIfUndelivered: ['primary'] },
      { targetId: 'primary' },
    ])
    const { deliver } = r.build([ref('primary', 'x'), ref('fallback', 'y')], [g])
    const report = await deliver(g, NOTIFICATION)
    expect(r.sent.map((s) => s.targetId)).toEqual(['primary'])
    expect(report.outcomes.map((o) => [o.targetId, o.status])).toEqual([
      ['fallback', 'skipped'],
      ['primary', 'sent'],
    ])
  })

  it('members of the SAME notifier kind all start before any resolves', async () => {
    const r = rig()
    const opens: (() => void)[] = []
    for (const id of ['e1', 'e2', 'e3', 'e4', 'e5']) {
      r.gates.set(
        id,
        new Promise<void>((resolve) => {
          opens.push(resolve)
        }),
      )
    }
    const ids = ['e1', 'e2', 'e3', 'e4', 'e5']
    const g = group([...ids.map((targetId) => ({ targetId })), { targetId: 'zentik' }])
    const { deliver } = r.build(
      [...ids.map((id) => ref(id, 'alexa')), ref('zentik', 'zentik')],
      [g],
    )
    const pending = deliver(g, NOTIFICATION)
    await flush()
    expect(r.sent.map((s) => s.targetId).sort()).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'zentik'])
    for (const open of opens) open()
    await pending
    expect(r.sent).toHaveLength(6)
  })
})

describe('a group send never outlives its caller (planning#1177)', () => {
  const NOTIFICATION_WITH_DEVICE: Notification = { ...NOTIFICATION, deviceId: 5356 }
  const settleOpen = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  function slowGate(): { readonly promise: Promise<void>; readonly open: () => void } {
    let open: () => void = () => undefined
    const promise = new Promise<void>((resolve) => {
      open = resolve
    })
    return { promise, open }
  }

  it('bounds a member strictly below the default request bound of its caller', () => {
    expect(GROUP_MEMBER_BOUND_MS).toBeLessThan(DEFAULT_UDS_REQUEST_TIMEOUT_MS)
  })

  it('keeps the answer margin under the caller bound', () => {
    expect(GROUP_MEMBER_BOUND_MS + GROUP_ANSWER_MARGIN_MS).toBeLessThanOrEqual(
      DEFAULT_UDS_REQUEST_TIMEOUT_MS,
    )
  })

  it('a primary that fails late and a slow fallback still answer inside one bound', async () => {
    const r = rig()
    const late = slowGate()
    r.gates.set('primary', late.promise)
    r.failing.add('primary')
    r.gates.set('fb', slowGate().promise)
    const g = group([{ targetId: 'primary' }, { targetId: 'fb', onlyIfUndelivered: ['primary'] }])
    const { provider } = r.build([ref('primary', 'x'), ref('fb', 'y')], [g], [], {
      memberBoundMs: 200,
    })
    setTimeout(() => late.open(), 120)
    const started = Date.now()
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION_WITH_DEVICE })
    expect(Date.now() - started).toBeLessThan(290)
    expect(result.members).toEqual([
      { targetId: 'primary', status: 'failed', error: 'boom' },
      { targetId: 'fb', status: 'pending' },
    ])
    expect(result.success).toBe(true)
  })

  it('a late failure is logged as a warning, a late success as info', async () => {
    const r = rig()
    const gate = slowGate()
    r.gates.set('a', gate.promise)
    r.failing.add('a')
    const g = group([{ targetId: 'a' }])
    const { provider } = r.build([ref('a', 'x')], [g], [], { memberBoundMs: 10 })
    await provider.send({ targetId: 'g1', notification: NOTIFICATION_WITH_DEVICE })
    gate.open()
    await settleOpen()
    expect(r.lines.find((l) => l.message === 'group member late outcome')?.level).toBe('warn')
  })

  it('answers at the member bound: a slow member is pending, the row is sent, the late outcome is logged with tags', async () => {
    const r = rig()
    const slow = slowGate()
    r.gates.set('alexa', slow.promise)
    const g = group([{ targetId: 'alexa' }, { targetId: 'zentik' }])
    const { provider } = r.build([ref('alexa', 'alexa'), ref('zentik', 'zentik')], [g], [], {
      memberBoundMs: 20,
    })
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION_WITH_DEVICE })
    expect(result.success).toBe(true)
    expect(result.members).toEqual([
      { targetId: 'alexa', status: 'pending' },
      { targetId: 'zentik', status: 'sent' },
    ])
    expect(r.lines.some((l) => l.message === 'group member still running at its bound')).toBe(true)
    slow.open()
    await settleOpen()
    const late = r.lines.find((l) => l.message === 'group member late outcome')
    expect(late?.tags).toMatchObject({ deviceId: 5356 })
    expect(late?.meta).toMatchObject({ targetId: 'alexa', status: 'sent' })
  })

  it('a group whose only member is pending is sent, not dead', async () => {
    const r = rig()
    r.gates.set('alexa', slowGate().promise)
    const g = group([{ targetId: 'alexa' }])
    const { provider } = r.build([ref('alexa', 'alexa')], [g], [], { memberBoundMs: 10 })
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result).toMatchObject({ success: true, members: [{ status: 'pending' }] })
  })

  it('the row is dead only when every attempted member failed', async () => {
    const r = rig()
    r.failing.add('a')
    r.failing.add('b')
    const g = group([{ targetId: 'a' }, { targetId: 'b' }, { targetId: 'off' }])
    const { provider } = r.build(
      [ref('a', 'x'), ref('b', 'x'), ref('off', 'x', { enabled: false })],
      [g],
    )
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result.success).toBe(false)
    expect(result.error).toContain('2 of 3')
  })

  it('logs a delivered member, not only the failures (D391)', async () => {
    const r = rig()
    const g = group([{ targetId: 'a' }])
    const { provider } = r.build([ref('a', 'x')], [g])
    await provider.send({ targetId: 'g1', notification: NOTIFICATION_WITH_DEVICE })
    const line = r.lines.find((l) => l.message === 'group member delivered')
    expect(line?.level).toBe('info')
    expect(line?.tags).toMatchObject({ deviceId: 5356, groupId: 'g1' })
    expect(line?.meta).toMatchObject({ targetId: 'a' })
  })

  it('a fallback is not tried while its primary is pending', async () => {
    const r = rig()
    r.gates.set('echo', slowGate().promise)
    const g = group([{ targetId: 'echo' }, { targetId: 'fb', onlyIfUndelivered: ['echo'] }])
    const { deliver } = r.build([ref('echo', 'alexa'), ref('fb', 'ntfy')], [g], [], {
      memberBoundMs: 10,
    })
    const report = await deliver(g, NOTIFICATION)
    expect(report.outcomes.map((o) => [o.targetId, o.status])).toEqual([
      ['echo', 'pending'],
      ['fb', 'skipped'],
    ])
  })
})

describe('a group post opens in the Notifications app (a reference per receiving person)', () => {
  const POST: Notification = { title: 'Hello', body: 'Group post', format: 'text', priority: 3 }
  const appMember = (id: string, owner: string): NotificationTargetRef =>
    ref(id, 'dominevo-app', { ownerUserId: owner })

  it('each app member is handed its OWN reference and the open target that names it', async () => {
    const r = rig()
    const g = group([{ targetId: 'a1' }, { targetId: 'b1' }, { targetId: 'mail' }])
    const { deliver } = r.build(
      [
        appMember('a1', 'alice'),
        appMember('b1', 'bob'),
        ref('mail', 'smtp', { ownerUserId: 'alice' }),
      ],
      [g],
    )
    const report = await deliver(g, POST, false, undefined, { openInApp: true })
    const open = (targetId: string) =>
      r.sent.find((s) => s.targetId === targetId)?.notification.open
    const refs = new Map(report.refs.map((entry) => [entry.targetId, entry.ref]))
    expect(refs.size).toBe(2)
    expect(refs.get('a1')).not.toBe(refs.get('b1'))
    expect(open('a1')).toMatchObject({ app: 'notifications', target: `delivery:${refs.get('a1')}` })
    expect(open('b1')).toMatchObject({ app: 'notifications', target: `delivery:${refs.get('b1')}` })
    expect(open('mail')).toBeUndefined()
    expect(report.refs.find((entry) => entry.targetId === 'a1')?.ref).toMatch(/^dlv_[\w-]{22}$/)
  })

  it('a member refused before the hand-off has no reference; one whose send failed keeps it', async () => {
    const r = rig()
    r.failing.add('b1')
    const g = group([{ targetId: 'a1' }, { targetId: 'b1' }, { targetId: 'off' }])
    const { deliver } = r.build(
      [
        appMember('a1', 'alice'),
        appMember('b1', 'bob'),
        ref('off', 'dominevo-app', { ownerUserId: 'carol', enabled: false }),
      ],
      [g],
    )
    const report = await deliver(g, POST, false, undefined, { openInApp: true })
    expect(report.refs.map((entry) => entry.targetId).sort()).toEqual(['a1', 'b1'])
  })

  it('the references are kept BEFORE the first push, and a push carries only a kept reference', async () => {
    const r = rig()
    const g = group([{ targetId: 'a1' }, { targetId: 'b1' }])
    const { deliver } = r.build([appMember('a1', 'alice'), appMember('b1', 'bob')], [g])
    const kept: string[] = []
    let sentWhenKept = -1
    await deliver(g, POST, false, undefined, {
      openInApp: true,
      beforePush: async (refs) => {
        sentWhenKept = r.sent.length
        kept.push(...refs.map((entry) => entry.ref))
      },
    })
    expect(sentWhenKept).toBe(0)
    expect(kept).toHaveLength(2)
    for (const sent of r.sent) {
      const open = sent.notification.open
      expect(open !== undefined && 'target' in open ? open.target : undefined).toMatch(
        /^delivery:dlv_/,
      )
      expect(kept.map((k) => `delivery:${k}`)).toContain(
        open !== undefined && 'target' in open ? open.target : '',
      )
    }
  })

  it('when keeping the references fails the push goes out without open and the report has none', async () => {
    const r = rig()
    const g = group([{ targetId: 'a1' }])
    const { deliver } = r.build([appMember('a1', 'alice')], [g])
    const report = await deliver(g, POST, false, undefined, {
      openInApp: true,
      beforePush: async () => {
        throw new Error('disk full')
      },
    })
    expect(r.sent).toHaveLength(1)
    expect(r.sent[0]?.notification.open).toBeUndefined()
    expect(report.refs).toEqual([])
    expect(r.lines.some((l) => l.level === 'warn' && l.message.includes('could not be kept'))).toBe(
      true,
    )
  })

  it('an authored link wins: no reference, the open stays the link', async () => {
    const r = rig()
    const g = group([{ targetId: 'a1' }])
    const { deliver } = r.build([appMember('a1', 'alice')], [g])
    const linked: Notification = {
      ...POST,
      clickUrl: 'https://example.com/x',
      open: { url: 'https://example.com/x', icon: 'external-link' },
    }
    const report = await deliver(g, linked, false, undefined, { openInApp: true })
    expect(report.refs).toEqual([])
    expect(r.sent[0]?.notification.open).toEqual(linked.open)
  })

  it('without the option (a rule delivery) no reference is minted and open is untouched', async () => {
    const r = rig()
    const g = group([{ targetId: 'a1' }])
    const { deliver } = r.build([appMember('a1', 'alice')], [g])
    const report = await deliver(g, POST)
    expect(report.refs).toEqual([])
    expect(r.sent[0]?.notification.open).toBeUndefined()
  })
})

describe('a member whose push never left is retried alone (planning#1406)', () => {
  const members = [{ targetId: 'a' }, { targetId: 'b' }]
  const targets = [ref('a', 'app'), ref('b', 'app')]

  it('keeps the answer a success when another member got it, and marks the never-left member', async () => {
    const r = rig()
    r.neverLeft.add('b')
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result.success).toBe(true)
    expect(result.members).toEqual([
      { targetId: 'a', status: 'sent' },
      { targetId: 'b', status: 'failed', error: 'refused', neverLeft: true },
    ])
  })

  it('a failure of unknown outcome keeps its old meaning: the row is sent, the member is not marked', async () => {
    const r = rig()
    r.failing.add('b')
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result.success).toBe(true)
    expect(result.members?.[1]).toEqual({ targetId: 'b', status: 'failed', error: 'boom' })
  })

  it('a retry that names its members sends only them, with no memory of the first pass', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { retryMembers: ['b'] } },
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['b'])
    expect(r.sent[0]?.notification.metadata).not.toHaveProperty('retryMembers')
    expect(result.members).toEqual([
      { targetId: 'a', status: 'skipped', reason: 'already-delivered' },
      { targetId: 'b', status: 'sent' },
    ])
    expect(result.success).toBe(true)
  })

  it('a member whose person may not see the subject is skipped for that reason, and its fallback fires', async () => {
    const r = rig()
    const { provider } = r.build(targets, [
      group([{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }]),
    ])
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { retryMembers: ['b'], barredMembers: ['a'] } },
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['b'])
    expect(r.sent[0]?.notification.metadata).not.toHaveProperty('barredMembers')
    expect(result.members).toEqual([
      { targetId: 'a', status: 'skipped', reason: 'subject-not-allowed' },
      { targetId: 'b', status: 'sent' },
    ])
  })

  it('a member left out by its person is skipped as stopped, and its fallback does not fire', async () => {
    const r = rig()
    const { provider } = r.build(targets, [
      group([{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }]),
    ])
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { stoppedMembers: ['a'] } },
    })
    expect(r.sent).toEqual([])
    expect(result.members).toEqual([
      { targetId: 'a', status: 'skipped', reason: 'stopped' },
      { targetId: 'b', status: 'skipped', reason: 'escalation-not-needed' },
    ])
  })

  it('the fallback of a member left out AND of one whose push failed gets it', async () => {
    const r = rig()
    r.neverLeft.add('b')
    const { provider } = r.build(
      [ref('a', 'app'), ref('b', 'app'), ref('c', 'app')],
      [
        group([
          { targetId: 'a' },
          { targetId: 'b' },
          { targetId: 'c', onlyIfUndelivered: ['a', 'b'] },
        ]),
      ],
    )
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { stoppedMembers: ['a'] } },
    })
    expect(result.members?.map((m) => [m.targetId, m.status])).toEqual([
      ['a', 'skipped'],
      ['b', 'failed'],
      ['c', 'sent'],
    ])
    // Reached through its fallback: nothing is left to retry.
    expect(result.members?.[1]).not.toHaveProperty('neverLeft')
  })

  it('the others get it without the list; a retry names the stop, not an earlier delivery', async () => {
    const r = rig()
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { stoppedMembers: ['a'], retryMembers: ['b'] } },
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['b'])
    expect(r.sent[0]?.notification.metadata).not.toHaveProperty('stoppedMembers')
    expect(result.success).toBe(true)
    expect(result.members?.[0]).toEqual({ targetId: 'a', status: 'skipped', reason: 'stopped' })
  })

  it('a member its own settings leave out keeps that reason, and its fallback fires', async () => {
    const r = rig()
    const { provider } = r.build(
      [ref('a', 'app', { enabled: false }), ref('b', 'app')],
      [group([{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }])],
    )
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { stoppedMembers: ['a'] } },
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['b'])
    expect(result.members?.[0]).toMatchObject({ reason: 'target-disabled' })
  })

  it('a member named for the retry is judged again: a disabled one is skipped, not pushed', async () => {
    const r = rig()
    const { provider } = r.build(
      [ref('a', 'app'), ref('b', 'app', { enabled: false })],
      [group(members)],
    )
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { retryMembers: ['b'] } },
    })
    expect(r.sent).toEqual([])
    expect(result.members?.[1]).toEqual({
      targetId: 'b',
      status: 'skipped',
      reason: 'target-disabled',
    })
  })

  it('a fallback is not fired by the retry of its primary', async () => {
    const r = rig()
    r.neverLeft.add('a')
    const g = group([{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }])
    const { provider } = r.build(targets, [g])
    const result = await provider.send({
      targetId: 'g1',
      notification: { ...NOTIFICATION, metadata: { retryMembers: ['a'] } },
    })
    expect(r.sent.map((s) => s.targetId)).toEqual(['a'])
    expect(result.members?.[0]).toMatchObject({ targetId: 'a', status: 'failed', neverLeft: true })
  })

  it('answers a failure only when nobody was reached, never-left included', async () => {
    const r = rig()
    r.neverLeft.add('a')
    r.neverLeft.add('b')
    const { provider } = r.build(targets, [group(members)])
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result.success).toBe(false)
    expect(result.members).toEqual([
      { targetId: 'a', status: 'failed', error: 'refused', neverLeft: true },
      { targetId: 'b', status: 'failed', error: 'refused', neverLeft: true },
    ])
  })

  it('a member whose fallback was sent is not marked for a retry: the person was reached', async () => {
    const r = rig()
    r.neverLeft.add('a')
    const g = group([{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }])
    const { provider } = r.build(targets, [g])
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result.members).toEqual([
      { targetId: 'a', status: 'failed', error: 'refused' },
      { targetId: 'b', status: 'sent' },
    ])
  })

  it('a fallback that never left is never marked: only its primary is retried', async () => {
    const r = rig()
    r.neverLeft.add('a')
    r.neverLeft.add('b')
    const g = group([{ targetId: 'a' }, { targetId: 'b', onlyIfUndelivered: ['a'] }])
    const { provider } = r.build(targets, [g])
    const result = await provider.send({ targetId: 'g1', notification: NOTIFICATION })
    expect(result.members).toEqual([
      { targetId: 'a', status: 'failed', error: 'refused', neverLeft: true },
      { targetId: 'b', status: 'failed', error: 'refused' },
    ])
  })
})
