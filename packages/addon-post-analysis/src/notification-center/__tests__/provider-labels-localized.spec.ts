/**
 * The provider's own words — a fault label, a consumable's name — travel as
 * English beside a catalog key and are worded at DELIVERY, in the recipient's
 * language, from the framework catalog (planning#851). A row with no key, or a
 * language with no translation, keeps the English.
 */
import {
  alertEpisodePayload,
  DeviceType,
  EventCategory,
  type Alert,
  type DeviceFault,
  type SystemEvent,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { NcDeviceLookup } from '../device-directory.js'
import { buildTemplateVars } from '../dispatcher.js'
import {
  incomingFromProviderConsumableBand,
  incomingFromSystemEvent,
  type NcSystemEventFacts,
} from '../event-intake.js'
import type { NcOutboxEntry } from '../outbox.js'
import type { NcRuleSubject } from '../rule-engine.js'
import { NcTextCatalog } from '../text-catalog.js'

const NOW = Date.UTC(2026, 11, 1, 12, 0)

const LOOKUP: NcDeviceLookup = (deviceId: number) => ({
  deviceId,
  type: DeviceType.Gateway,
  name: 'Velux gateway',
  isCamera: false,
})

const UNREACHABLE: DeviceFault = {
  code: 'unreachable',
  label: 'Gateway unreachable',
  labelKey: 'vocab:fault.velux.unreachable',
  severity: 'error',
}
const HOMECOM: DeviceFault = {
  code: '4711',
  label: 'HomeCom fault 4711',
  labelKey: 'vocab:fault.homecom.generic',
  labelParams: { code: '4711' },
  severity: 'warning',
}
const HM_UNREACH: DeviceFault = {
  code: 'UNREACH',
  label: 'Device unreachable',
  labelKey: 'vocab:fault.homematic.unreach',
  severity: 'error',
}
const DREAME_FILTER: DeviceFault = {
  code: '114',
  label: 'Washboard filter needs cleaning',
  labelKey: 'vocab:fault.dreame.vacuum.114',
  severity: 'error',
}
const UNKEYED: DeviceFault = { code: 'odd', label: 'Odd thing', severity: 'warning' }

function faultSubject(faults: readonly DeviceFault[]): NcRuleSubject {
  const alert: Alert = {
    id: 'device-error:9',
    category: 'device.error',
    severity: 'critical',
    title: 'Velux gateway: fault',
    message: 'fault',
    status: 'active',
    read: false,
    createdAt: NOW,
    updatedAt: NOW,
    source: { type: 'device', id: '9' },
    metadata: { episodeId: 'e9@1', faults },
  }
  const event: SystemEvent = {
    id: 'ev',
    timestamp: new Date(NOW),
    source: { type: 'addon', id: 'alert-center', nodeId: 'hub' },
    category: EventCategory.AlertEpisode,
    data: { ...alertEpisodePayload(alert, 'raised', NOW) },
  }
  const incoming = incomingFromSystemEvent(event, LOOKUP)
  if (incoming === null || incoming === undefined) throw new Error('no incoming event')
  return incoming.subject
}

function consumableSubject(item: {
  readonly key: string
  readonly label: string
  readonly labelKey?: string
}): NcRuleSubject {
  const facts: NcSystemEventFacts = {
    eventId: 'ev-c',
    timestamp: NOW,
    category: EventCategory.DeviceStateChanged,
    data: {},
  }
  return incomingFromProviderConsumableBand({
    facts,
    deviceId: 9,
    band: 'low',
    item: { ...item, form: 'tank' },
    attention: 'low',
    identity: { deviceId: 9, type: DeviceType.Gateway, name: 'Feeder', isCamera: false },
  }).subject
}

function entryOf(subject: NcRuleSubject): NcOutboxEntry {
  return {
    id: 'r:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 9,
    recordKind: 'system-event',
    recordId: 'ev',
    trackId: 'x',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    payload: {
      ruleName: 'Faults',
      delivery: 'system-event',
      priority: 3,
      media: 'none',
      subject: {
        deviceId: 9,
        className: 'system',
        zones: [],
        timestamp: NOW,
        ...(subject.systemEvent !== undefined ? { systemEvent: subject.systemEvent } : {}),
      },
    },
  }
}

function vars(subject: NcRuleSubject, language: 'en' | 'it') {
  return buildTemplateVars(new NcTextCatalog({ language }), entryOf(subject), 'Device', [], 'UTC')
}

describe('a provider fault label in the recipient language', () => {
  it('words a Velux fault in Italian and keeps the English for an English recipient', () => {
    const subject = faultSubject([UNREACHABLE])
    expect(vars(subject, 'en')['faultLabel']).toBe('Gateway unreachable')
    expect(vars(subject, 'it')['faultLabel']).toBe('Gateway non raggiungibile')
    expect(vars(subject, 'it')['faults']).toBe('Gateway non raggiungibile')
    expect(vars(subject, 'it')['faultsDetail']).toBe('Gateway non raggiungibile (unreachable)')
  })

  it('fills the catalog placeholders from the fault params', () => {
    const subject = faultSubject([HOMECOM])
    expect(vars(subject, 'it')['faultLabel']).toBe('Guasto HomeCom 4711')
    expect(vars(subject, 'en')['faultLabel']).toBe('HomeCom fault 4711')
  })

  it('words a Homematic and a Dreame fault in Italian, in the title text the notification uses', () => {
    expect(vars(faultSubject([HM_UNREACH]), 'it')['faults']).toBe('Dispositivo non raggiungibile')
    expect(vars(faultSubject([DREAME_FILTER]), 'it')['faults']).toBe(
      'Il filtro della base di lavaggio va pulito',
    )
    expect(vars(faultSubject([DREAME_FILTER]), 'en')['faults']).toBe(
      'Washboard filter needs cleaning',
    )
  })

  it('a fault with no key stays English in every language, beside a keyed one', () => {
    const subject = faultSubject([UNREACHABLE, UNKEYED])
    expect(vars(subject, 'it')['faults']).toBe('Gateway non raggiungibile, Odd thing')
  })

  it('never leaks the renderer-only params into the template variables', () => {
    expect(vars(faultSubject([UNREACHABLE]), 'it')).not.toHaveProperty('faultRefs')
  })
})

describe('a provider consumable name in the recipient language', () => {
  const FOOD = {
    key: 'foodTank',
    label: 'Food in the tank',
    labelKey: 'vocab:consumable.petkit.foodTank',
  }

  it('words a Petkit tank in Italian', () => {
    const subject = consumableSubject(FOOD)
    expect(vars(subject, 'en')['item']).toBe('Food in the tank')
    expect(vars(subject, 'it')['item']).toBe('Cibo nel serbatoio')
  })

  it('an item with no key keeps its frozen English', () => {
    const subject = consumableSubject({ key: 'mystery', label: 'Mystery part' })
    expect(vars(subject, 'it')['item']).toBe('Mystery part')
  })

  it('never leaks the renderer-only params into the template variables', () => {
    expect(vars(consumableSubject(FOOD), 'it')).not.toHaveProperty('itemLabelKey')
  })
})
