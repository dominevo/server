/**
 * planning#1550 part B: an alarm button says what it does (`alarm`), so the app can draw its own
 * controls. Driven through the real mint, the real app notifier and the real push builder.
 *
 * Disarm: drop `alarm` from `actionsOf` -> every pushed case fails; cut the name on a code unit ->
 * the accent and emoji cases fail. The shrink order is held by the push builder's own spec.
 */
import type { AlarmArmMode } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { clipToBytes } from '../action-buttons.js'
import type { NcOutboxSystemEvent } from '../dispatcher.js'
import { NC_ALARM_ANNOUNCE_RULE_ID } from '../mint-buttons.js'
import type { NcOutboxEntry } from '../outbox.js'
import {
  makePhoneWorld,
  type OpenedPush,
  phone,
  PHONE_NOW,
  type PhoneWorld,
} from './support/phone-world.js'

const PANEL = 900
const CAMERA = 55
const SENSOR = 56
const MODES: readonly AlarmArmMode[] = ['home', 'away', 'night']
const ANN = phone(7, 'ann')

type AlarmEvent = Pick<NcOutboxSystemEvent, 'kind'> & Partial<NcOutboxSystemEvent>

function world(nameOf?: () => Promise<string | null>): PhoneWorld {
  return makePhoneWorld({
    rule: null,
    targets: [ANN],
    panel: { deviceId: PANEL, modes: MODES },
    ...(nameOf === undefined ? {} : { deviceName: nameOf }),
  })
}

async function pushed(w: PhoneWorld, event: AlarmEvent): Promise<OpenedPush> {
  const row: NcOutboxEntry = {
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
  }
  expect(await w.dispatcher.deliver(row)).toMatchObject({ ok: true })
  const push = w.pushes[0]
  if (push === undefined) throw new Error('nothing was pushed')
  return push
}

function triggered(sourceDeviceId?: number): AlarmEvent {
  return {
    kind: 'alarm-triggered',
    alarmSource: {
      ruleId: 'r-hall',
      ruleName: 'Hall',
      deviceId: CAMERA,
      ...(sourceDeviceId === undefined ? {} : { sourceDeviceId }),
      recordId: 'ev',
      className: 'person',
      timestamp: PHONE_NOW,
    },
  }
}

const markers = (push: OpenedPush): unknown[] => push.act.map((a) => a['alarm'])

describe('the alarm marker on a push', () => {
  it('says the mode on each arming button', async () => {
    expect(markers(await pushed(world(), { kind: 'alarm-disarmed' }))).toEqual(
      MODES.map((mode, index) => ({
        do: 'arm',
        mode,
        ...(index === 0 ? { current: 'disarmed' } : {}),
      })),
    )
  })

  it('says disarm, and arm-anyway, with nothing else', async () => {
    expect(markers(await pushed(world(), { kind: 'alarm-armed' }))[0]).toEqual({
      do: 'disarm',
    })
    const refused = {
      kind: 'alarm-arm-refused',
      data: { refusalId: 'x' },
    } as const
    expect(markers(await pushed(world(), refused))[0]).toEqual({
      do: 'arm-anyway',
    })
  })

  it('names the camera a bypass leaves out and says it is the camera', async () => {
    const push = await pushed(
      world(async () => 'Hall'),
      triggered(),
    )
    expect(markers(push).slice(0, 2)).toEqual([
      { do: 'disarm' },
      { do: 'bypass-input', device: 'Hall', camera: true },
    ])
    // The button itself is as it was.
    expect(push.act[1]).toMatchObject({ t: 'RULE', authenticationRequired: true })
    expect(push.act[1]).not.toHaveProperty('icon')
  })

  it('names the sensor, not its camera, when a sensor set it off', async () => {
    const asked: number[] = []
    const w = makePhoneWorld({
      rule: null,
      targets: [ANN],
      panel: { deviceId: PANEL, modes: MODES },
      deviceName: async (id) => {
        asked.push(id)
        return id === SENSOR ? 'Hall window' : 'Hall'
      },
    })
    expect(markers(await pushed(w, triggered(SENSOR)))[1]).toEqual({
      do: 'bypass-input',
      device: 'Hall window',
    })
    expect(asked).toContain(SENSOR)
  })

  it.each([
    ['nobody knows the name', async () => null],
    ['the name could not be read', async () => Promise.reject(new Error('down'))],
  ])('leaves the name out when %s, and keeps the button', async (_why, nameOf) => {
    const push = await pushed(world(nameOf), triggered())
    expect(markers(push)[1]).toEqual({ do: 'bypass-input', camera: true })
  })
})

describe('the 64 byte edge of a device name', () => {
  const bytes = (text: string): number => Buffer.byteLength(text, 'utf8')
  const FAMILY = '👨‍👩‍👧'

  it.each([
    ['64 plain letters stay whole', 'a'.repeat(64), 'a'.repeat(64)],
    ['the 65th letter goes', 'a'.repeat(65), 'a'.repeat(64)],
    ['an accent that ends on byte 64 stays', `${'a'.repeat(62)}è`, `${'a'.repeat(62)}è`],
    ['an accent across byte 64 goes whole', `${'a'.repeat(63)}è`, 'a'.repeat(63)],
    // The accent as its own code point: it never leaves its letter.
    ['a letter goes with its own accent', `${'a'.repeat(62)}e\u0300`, 'a'.repeat(62)],
    ['an emoji across byte 64 goes whole', `${'a'.repeat(61)}🚪`, 'a'.repeat(61)],
    ['a joined emoji is one character', `${'a'.repeat(50)}${FAMILY}`, 'a'.repeat(50)],
    ['no space is left at the cut', `${'a'.repeat(63)} b`, 'a'.repeat(63)],
  ])('%s', (_name, text, expected) => {
    expect(clipToBytes(text, 64)).toBe(expected)
    expect(bytes(expected)).toBeLessThanOrEqual(64)
  })

  it('a long name is cut on the pushed button', async () => {
    const push = await pushed(
      world(async () => 'è'.repeat(40)),
      triggered(),
    )
    expect(markers(push)[1]).toMatchObject({ device: 'è'.repeat(32) })
  })
})
