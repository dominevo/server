/** `{{openedBy}}` and the default title of a lock's opening (planning#1683). */
import type { DevicePrincipal, SensorEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildTemplateVars, renderRowTitle } from '../dispatcher.js'
import {
  frozenLockOpener,
  lockOpenerOf,
  openedByText,
  type NcLockCommandBy,
  type NcLockOpener,
} from '../lock-opener.js'
import type { NcOutboxEntry } from '../outbox.js'
import { subjectFromSensorEvent } from '../rule-engine.js'
import type { NcSensorEdgeFacts } from '../sensor-edge-facts.js'
import { shippedNcTextCatalog } from '../text-catalog.js'

const AT = 1_753_000_000_000

const principal = (over: Partial<DevicePrincipal>): DevicePrincipal => ({
  kind: 'lock-user',
  userRef: null,
  name: null,
  method: 'remote',
  source: 'lock',
  ...over,
})
const change = (state: string, who: DevicePrincipal | null = null): SensorEvent => ({
  id: '1',
  deviceId: 5,
  sourceDeviceId: 5,
  kind: 'lock',
  value: {
    state,
    lastOperation: { operation: state === 'locked' ? 'lock' : 'unlock', at: AT, principal: who },
  },
  timestamp: AT,
})
const openerOf = (
  ev: SensorEvent,
  commandBy?: NcLockCommandBy,
  edge?: NcSensorEdgeFacts,
): NcLockOpener | undefined =>
  frozenLockOpener(subjectFromSensorEvent(ev, undefined, undefined, edge), commandBy).lockOpener

const service: NcLockCommandBy = { kind: 'named', name: 'Voice bridge' }

describe('who opened it', () => {
  it('the lock user first, then the command, then the method, then unknown', () => {
    expect(openerOf(change('unlocked', principal({ name: 'Anna' })), service)).toEqual({
      kind: 'named',
      name: 'Anna',
    })
    expect(openerOf(change('unlocked', principal({ userRef: '3' })), service)).toEqual({
      kind: 'slot',
      slot: 3,
    })
    expect(openerOf(change('unlocked', principal({})), service)).toEqual(service)
    expect(openerOf(change('unlocked', principal({ method: 'manual' })))).toEqual({
      kind: 'method',
      method: 'manual',
    })
    expect(openerOf(change('unlocked'))).toEqual({ kind: 'unknown' })
    expect(lockOpenerOf(principal({ userRef: 'a81f', method: 'unknown' }), undefined)).toEqual({
      kind: 'unknown',
    })
  })

  it('only on an opening: not when it locks, not on a second edge, not on "still open"', () => {
    expect(openerOf(change('locked', principal({ name: 'Anna' })))).toBeUndefined()
    expect(openerOf(change('unlocked'), undefined, { repeated: true })).toBeUndefined()
    const subject = subjectFromSensorEvent(change('unlocked'))
    expect(frozenLockOpener({ ...subject, sensorDwell: { phase: 'start' } })).toEqual({})
  })
})

function title(language: 'en' | 'it', lockOpener: NcLockOpener | undefined): string {
  const texts = shippedNcTextCatalog(language)
  const entry: NcOutboxEntry = {
    id: 'r:e:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 5,
    recordKind: 'device-event',
    recordId: 'e',
    status: 'pending',
    attempts: 0,
    createdAt: AT,
    updatedAt: AT,
    nextAttemptAt: AT,
    payload: {
      ruleName: 'Locks',
      delivery: 'device-event',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: 5,
        className: 'lock',
        zones: [],
        timestamp: AT,
        sensor: { deviceId: 5, name: 'Front door' },
        sensorState: 'unlocked',
        ...(lockOpener !== undefined ? { lockOpener } : {}),
      },
    },
  }
  return renderRowTitle(texts, entry, buildTemplateVars(texts, entry, '', []))
}

describe('the default title', () => {
  it.each<[NcLockOpener | undefined, string, string]>([
    [{ kind: 'named', name: 'Anna' }, 'Front door opened by Anna', 'Front door aperta da Anna'],
    [{ kind: 'slot', slot: 3 }, 'Front door opened by User 3', 'Front door aperta da Utente 3'],
    [
      { kind: 'automation' },
      'Front door opened by an automation',
      "Front door aperta da un'automazione",
    ],
    [{ kind: 'method', method: 'manual' }, 'Front door opened by hand', 'Front door aperta a mano'],
    [
      { kind: 'method', method: 'rfid' },
      'Front door opened with a badge',
      'Front door aperta con una tessera',
    ],
    [
      { kind: 'unknown' },
      'Front door opened, not known by whom',
      'Front door aperta, non si sa da chi',
    ],
    [
      { kind: 'not-fully-locked' },
      'Front door is not fully locked',
      'Front door non è chiusa del tutto',
    ],
    [undefined, 'Front door unlocked', 'Front door aperta'],
  ])('%o', (opener, en, it_) => {
    expect(title('en', opener)).toBe(en)
    expect(title('it', opener)).toBe(it_)
  })

  it('a lock that is not fully locked says nothing about who, in the title and in {{openedBy}}', () => {
    for (const lang of ['en', 'it'] as const) {
      const said = openedByText(shippedNcTextCatalog(lang), { kind: 'not-fully-locked' })
      expect(said).toBe(openedByText(shippedNcTextCatalog(lang), { kind: 'unknown' }))
    }
  })

  it('every method a lock can report has its sentence in both languages', () => {
    const methods = ['pin', 'fingerprint', 'finger-vein', 'face', 'biometric'] as const
    for (const method of [...methods, 'remote', 'auto', 'schedule'] as const) {
      expect(title('en', { kind: 'method', method })).toMatch(/^Front door opened \S/)
      expect(title('it', { kind: 'method', method })).toMatch(/^Front door aperta \S/)
    }
  })
})
