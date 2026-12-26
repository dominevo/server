/**
 * planning#1550 part A: from a locked phone, an alarm notification can no longer disarm, exclude
 * an input or arm around an open door. Driven through the real mint, the real app notifier and the
 * real push builder; the assertion is on what the phone opens.
 *
 * Disarm, one per gate:
 *  - drop `unlockFirst` from one button of `buildAlarmButtons` -> that button's case fails;
 *  - push the unlock draft into `drafts` -> "each code runs its own button" fails (the drafts are
 *    matched by position);
 *  - do not register it in `unlockDrafts` -> every case fails, the flag is dropped;
 *  - give an `arm` from disarmed an unlock -> "arming a disarmed alarm stays free" fails;
 *  - drop it from a mode change -> "a mode change asks for the unlock" fails;
 *  - offer it whatever `discardsUnlock` says -> the two "discards the unlock" cases fail.
 */
import type { AlarmArmMode, NotificationAction } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { buildAlarmButtons, type NcAlarmButtonMint } from '../action-buttons.js'
import {
  ALARM_DISARM_TTL_MS,
  type NcActionGrant,
  NcActionRefusedError,
  type NcAlarmGrant,
} from '../action-token.js'
import type { NcOutboxSystemEvent } from '../dispatcher.js'
import { mintButtons, NC_ALARM_ANNOUNCE_RULE_ID } from '../mint-buttons.js'
import type { NcOutboxEntry } from '../outbox.js'
import { createRuleActionHandler } from '../rule-action-plane.js'
import { callPlane, closeAskServers } from './support/ask-world.js'
import {
  chat,
  group,
  makePhoneWorld,
  PHONE_NOW,
  type PhoneWorld,
  type PhoneWorldOptions,
  phone,
} from './support/phone-world.js'

afterEach(closeAskServers)

const PANEL = 900
const MODES: readonly AlarmArmMode[] = ['home', 'away', 'night']
const ANN = phone(7, 'ann')

function world(options: Partial<PhoneWorldOptions> = {}): PhoneWorld {
  return makePhoneWorld({
    rule: null,
    targets: [ANN],
    panel: { deviceId: PANEL, modes: MODES },
    ...options,
  })
}

const SOURCE = {
  ruleId: 'r-hall',
  ruleName: 'Hall',
  deviceId: 55,
  recordId: 'ev-55',
  className: 'person',
  timestamp: PHONE_NOW - 1_000,
}

function alarmRow(
  event: Pick<NcOutboxSystemEvent, 'kind'> & Partial<NcOutboxSystemEvent>,
  overrides: Partial<NcOutboxEntry> = {},
): NcOutboxEntry {
  return {
    id: `alarm:${event.kind}`,
    ruleId: NC_ALARM_ANNOUNCE_RULE_ID,
    targetId: ANN.id,
    deviceId: PANEL,
    recordKind: 'system-event',
    recordId: `t-${event.kind}`,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: PHONE_NOW,
    updatedAt: PHONE_NOW,
    payload: {
      ruleName: 'Alarm',
      delivery: 'system-event',
      priority: 4,
      media: 'none',
      subject: {
        deviceId: PANEL,
        className: '',
        zones: [],
        timestamp: PHONE_NOW,
        systemEvent: { subject: 'alarm', data: {}, title: 'Alarm', body: 'Alarm', ...event },
      },
    },
    ...overrides,
  }
}

const HOME = { data: { currentMode: 'home' } } as const
const TRIGGERED = {
  kind: 'alarm-triggered',
  alarmSource: SOURCE,
  ...HOME,
} as const
const REFUSED = {
  kind: 'alarm-arm-refused',
  data: { refusalId: 'refusal-1' },
} as const

/** The grant a pushed code names, taken without spending anything else. */
function grantOf(w: PhoneWorld, code: unknown): NcAlarmGrant {
  const held = w.tokens.peek(String(code))
  if (!held.ok || held.grant.kind !== 'alarm') throw new Error(`no alarm grant for ${String(code)}`)
  return held.grant
}

describe('the alarm buttons a phone is pushed', () => {
  it.each([
    ['Disarm', { kind: 'alarm-armed' } as const, 0, 'disarm'],
    ['Exclude this input', TRIGGERED, 1, 'bypass-input'],
    ['Arm anyway', REFUSED, 0, 'arm-anyway'],
  ])('%s asks for the unlock, and its code runs that button', async (_name, event, at, action) => {
    const w = world()
    expect(await w.dispatcher.deliver(alarmRow(event))).toMatchObject({ ok: true })
    const entry = w.pushes[0]?.act[at]
    expect(entry).toMatchObject({ t: 'RULE', authenticationRequired: true })
    expect(grantOf(w, entry?.['c']).action).toBe(action)
  })

  it.each([
    'alarm-arming',
    'alarm-armed',
    'alarm-pending',
    'alarm-triggered',
    'alarm-rearmed',
    'alarm-check-failed',
  ] as const)('%s: a mode change asks for the unlock and lives as long as Disarm', async (kind) => {
    const w = world()
    await w.dispatcher.deliver(alarmRow({ kind, ...HOME }))
    const act = w.pushes[0]?.act ?? []
    expect(act.map((a) => a['alarm'])).toEqual([
      { do: 'disarm', current: 'home' },
      { do: 'arm', mode: 'away' },
      { do: 'arm', mode: 'night' },
    ])
    for (const entry of act) {
      expect(entry).toMatchObject({ authenticationRequired: true })
      const grant = grantOf(w, entry['c'])
      expect(grant).toMatchObject({ backgroundOnly: true })
      expect(grant.expiresAt - PHONE_NOW).toBe(ALARM_DISARM_TTL_MS)
    }
  })

  it('arming a disarmed alarm stays free: one button per mode, none asking for the unlock', async () => {
    const w = world()
    await w.dispatcher.deliver(alarmRow({ kind: 'alarm-disarmed' }))
    const act = w.pushes[0]?.act ?? []
    expect(act).toHaveLength(MODES.length)
    for (const [index, entry] of act.entries()) {
      expect(entry).not.toHaveProperty('authenticationRequired')
      const grant = grantOf(w, entry['c'])
      expect(grant).toMatchObject({
        action: 'arm',
        mode: MODES[index],
        onlyFromDisarmed: true,
      })
      expect(grant.expiresAt - PHONE_NOW).toBe(15 * 60_000)
    }
  })

  it('each code runs its own button when two of them ask for the unlock', async () => {
    const w = world()
    const minted = await mintButtons(w.mintHost, {
      ruleId: NC_ALARM_ANNOUNCE_RULE_ID,
      ruleName: 'Alarm',
      deviceId: PANEL,
      targetId: ANN.id,
      systemEvent: { subject: 'alarm', title: '', body: '', ...TRIGGERED },
    })
    const idIn = (url: string | undefined): string =>
      new URL(url ?? '').pathname.split('/').at(-1) ?? ''
    expect(minted.map((b) => b.id)).toEqual([
      'alarm-disarm',
      'alarm-bypass-input',
      'alarm-arm-away',
      'alarm-arm-night',
    ])
    for (const [index, action] of (['disarm', 'bypass-input', 'arm', 'arm'] as const).entries()) {
      const button = minted[index]
      expect(grantOf(w, idIn(button?.url)).action).toBe(action)
      expect(grantOf(w, idIn(button?.unlock?.url)).action).toBe(action)
      expect(button?.unlock?.url).not.toBe(button?.url)
      // The unlock link runs only on a POST; the plain one is what it always was.
      expect(grantOf(w, idIn(button?.unlock?.url))).toMatchObject({
        backgroundOnly: true,
        label: button?.label,
      })
      expect(grantOf(w, idIn(button?.url))).not.toHaveProperty('backgroundOnly')
    }
  })

  it('through a notifier group every phone is asked too', async () => {
    const w = world({
      targets: [
        ANN,
        phone(8, 'bob'),
        group('g', 'ann', [{ targetId: ANN.id }, { targetId: phone(8, 'bob').id }]),
      ],
    })
    await w.dispatcher.deliver(alarmRow(TRIGGERED, { targetId: 'g' }))
    expect(w.pushes).toHaveLength(2)
    for (const push of w.pushes) {
      expect(push.act.map((a) => a['authenticationRequired'])).toEqual([true, true, true, true])
    }
  })

  it('a push that takes the place of one already on screen asks again, trimmed copy included', async () => {
    const w = world()
    await w.dispatcher.deliver(
      alarmRow({ kind: 'alarm-pending', alarmSource: SOURCE, ...HOME }, { id: 'd1' }),
    )
    await w.dispatcher.deliver(alarmRow({ ...TRIGGERED, body: 'x'.repeat(4_000) }, { id: 'd2' }))
    const [first, second] = w.pushes
    // Same rule and device: the second replaces the first on the lock screen.
    expect(second?.collapseId).toBe(first?.collapseId)
    expect(first?.act.map((a) => a['authenticationRequired'])).toEqual([true, true, true, true])
    // The second had to be trimmed: the phone fetches the full copy, whose buttons ask as well.
    expect(second?.step).not.toBe('full')
    const ref = w.index.refOf('d2') ?? ''
    const full = w.parked.take({ deliveryRef: ref, deviceId: 7, userId: 'ann' })
    if (full.kind !== 'hit') throw new Error('the full content must be parked')
    expect(w.open(full.sealed)['act']).toMatchObject([
      { t: 'RULE', authenticationRequired: true },
      { t: 'RULE', authenticationRequired: true },
      { t: 'RULE', authenticationRequired: true },
      { t: 'RULE', authenticationRequired: true },
    ])
  })

  /** A world whose hub signs the plain link of a button and then fails on its unlock link. */
  function worldWithoutUnlockLinks(targets: PhoneWorldOptions['targets']): PhoneWorld {
    let calls = 0
    const w: PhoneWorld = world({
      targets,
      dispatcher: {
        buildActions: (input) =>
          mintButtons(
            {
              ...w.mintHost,
              deps: {
                ...w.mintHost.deps,
                mintActionUrl: async ({ id }) =>
                  (calls += 1) % 2 === 1 ? `https://hub.example.com/${id}` : null,
              },
            },
            input,
          ),
      },
    })
    return w
  }
  const BOB = phone(8, 'bob')
  const CHAT = chat('c1', 'ann')
  const OTHER_CHAT = chat('c2', 'ann')

  it.each([
    ['the app', [ANN], ANN.id],
    [
      'a group with one phone',
      [BOB, CHAT, group('g', 'ann', [{ targetId: CHAT.id }, { targetId: BOB.id }])],
      'g',
    ],
    ['a kind nobody described', [{ ...CHAT, kind: 'unheard-of' }], CHAT.id],
  ])('%s: a button whose unlock link cannot be signed is left out', async (_n, targets, to) => {
    const w = worldWithoutUnlockLinks(targets)
    await w.dispatcher.deliver(alarmRow({ kind: 'alarm-armed' }, { targetId: to }))
    expect(w.sends).toHaveLength(1)
    expect(w.sends[0]?.notification.actions ?? []).toEqual([])
    expect(w.logs.some((l) => l.message.includes('unlock link could not be signed'))).toBe(true)
  })

  it.each([
    ['a notifier', [CHAT], CHAT.id],
    [
      'a group of such notifiers',
      [CHAT, OTHER_CHAT, group('g', 'ann', [{ targetId: CHAT.id }, { targetId: OTHER_CHAT.id }])],
      'g',
    ],
  ])('%s that discards the unlock keeps Disarm, and changes the mode only from disarmed', async (_n, targets, to) => {
    const w = worldWithoutUnlockLinks(targets)
    const sent = async (row: NcOutboxEntry): Promise<readonly NotificationAction[]> => {
      await w.dispatcher.deliver(row)
      return w.sends.at(-1)?.notification.actions ?? []
    }
    const armed = await sent(alarmRow({ kind: 'alarm-armed', ...HOME }, { targetId: to }))
    expect(armed.map((a) => a.id)).toEqual(['alarm-disarm'])
    expect(armed[0]?.url).toContain('https://hub.example.com/')
    expect(armed[0]).not.toHaveProperty('unlock')
  })

  it('a notifier that discards the unlock is offered the modes of a disarmed alarm', async () => {
    const w = world({ targets: [CHAT] })
    const ids = async (event: Parameters<typeof alarmRow>[0]): Promise<readonly string[]> => {
      await w.dispatcher.deliver(alarmRow(event, { id: event.kind, targetId: CHAT.id }))
      return (w.sends.at(-1)?.notification.actions ?? []).map((a) => a.id)
    }
    const modes = MODES.map((mode) => `alarm-arm-${mode}`)
    expect(await ids({ kind: 'alarm-disarmed' })).toEqual(modes)
    const refused = { refusalId: 'refusal-1' }
    expect(
      await ids({ kind: 'alarm-arm-refused', data: { ...refused, currentMode: 'disarmed' } }),
    ).toEqual(['alarm-arm-anyway', ...modes])
    // Armed, ringing, or a row that does not say: a plain link there could end a siren.
    expect(
      await ids({ kind: 'alarm-arm-refused', data: { ...refused, currentMode: 'home' } }),
    ).toEqual(['alarm-arm-anyway'])
    expect(await ids(TRIGGERED)).toEqual(['alarm-disarm', 'alarm-bypass-input'])
    expect(await ids({ kind: 'alarm-rearmed' })).toEqual(['alarm-disarm'])
  })
})

describe('what the hub itself checks', () => {
  /**
   * NOT a wish, a record of what is true: the unlock is asked by the phone and never proven to the
   * hub. A caller holding the phone's credential and the code runs the button with no proof.
   */
  it('runs a pushed code with no proof of the unlock: the guard is the phone, not the hub', async () => {
    const w = world()
    await w.dispatcher.deliver(alarmRow({ kind: 'alarm-armed' }))
    const ref = w.index.refOf('alarm:alarm-armed')
    const ran: NcActionGrant[] = []
    const handler = createRuleActionHandler({
      index: w.index,
      registry: w.tokens,
      run: async (grant) => void ran.push(grant),
      logger: w.mintHost.logger,
    })
    const code = String(w.pushes[0]?.act[0]?.['c'])
    const reply = await callPlane(handler, `/${ref}/${code}`, 'ann', { method: 'POST' })
    expect(reply.status).toBe(200)
    expect(ran.map((g) => (g.kind === 'alarm' ? g.action : g.kind))).toEqual(['disarm'])
    // Another person's credential is refused, as before.
    expect((await callPlane(handler, `/${ref}/${code}`, 'bob', { method: 'POST' })).status).toBe(
      404,
    )
  })

  it('says why a button did nothing in a word of its own, beside the reason an older app reads', async () => {
    const w = world()
    await w.dispatcher.deliver(alarmRow({ kind: 'alarm-armed', ...HOME }))
    const handler = createRuleActionHandler({
      index: w.index,
      registry: w.tokens,
      run: async () => {
        throw new NcActionRefusedError('Already there', 'already-in-mode')
      },
      logger: w.mintHost.logger,
    })
    const path = `/${w.index.refOf('alarm:alarm-armed')}/${String(w.pushes[0]?.act[1]?.['c'])}`
    const reply = await callPlane(handler, path, 'ann', { method: 'POST' })
    expect(reply.status).toBe(409)
    expect(JSON.parse(reply.text)).toEqual({
      reason: 'refused',
      why: 'already-in-mode',
      detail: 'Already there',
    })
  })
})

describe('buildAlarmButtons', () => {
  it('asks for a second URL marked unlock on every button that weakens the alarm, and no other', () => {
    const minted: NcAlarmButtonMint[] = []
    const base = {
      panel: { deviceId: PANEL, availableModes: MODES },
      mintUrl: (input: NcAlarmButtonMint): string => {
        minted.push(input)
        return `u${minted.length}`
      },
      labels: { disarm: 'd', arm: (m: AlarmArmMode) => m, armAnyway: 'a', bypassInput: 'b' },
    }
    const input = { ruleId: 'r', ruleName: 'R', inputDeviceId: 1, cameraId: 2, notedAt: 3 }
    const all = [
      ...buildAlarmButtons({
        ...base,
        kind: 'alarm-triggered',
        current: 'home',
        bypassable: input,
      }),
      ...buildAlarmButtons({
        ...base,
        kind: 'alarm-arm-refused',
        current: 'disarmed',
        refusalId: 'x',
      }),
      ...buildAlarmButtons({ ...base, kind: 'alarm-disarmed' }),
    ]
    expect(all.filter((b) => b.unlock !== undefined).map((b) => b.id)).toEqual([
      'alarm-disarm',
      'alarm-bypass-input',
      'alarm-arm-away',
      'alarm-arm-night',
      'alarm-arm-anyway',
    ])
    expect(
      minted.flatMap((m) => (m.unlock === undefined ? [] : [[m.action, m.unlock.label]])),
    ).toEqual([
      ['disarm', 'd'],
      ['bypass-input', 'b'],
      ['arm', 'away'],
      ['arm', 'night'],
      ['arm-anyway', 'a'],
    ])
  })
})
