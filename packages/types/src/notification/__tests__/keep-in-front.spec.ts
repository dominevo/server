import { describe, expect, it } from 'vitest'
import { NotificationSchema } from '../../capabilities/notification-output.cap.js'
import { NotificationRaiseInputSchema } from '../../capabilities/notification-send.cap.js'
import {
  RuleKindSchema,
  SaveSourceRuleInputSchema,
  SourceRuleSchema,
} from '../../capabilities/notification-source.cap.js'
import { SaveAppRuleInputSchema } from '../../capabilities/app-rules.cap.js'
import { NcRuleInputSchema, NcRulePatchSchema } from '../../capabilities/notification-rules.cap.js'
import {
  defaultDelivery,
  KEEP_IN_FRONT_MINUTES,
  keepInFrontField,
  KeepInFrontMinSchema,
  keepInFrontMinOf,
  keepInFrontMinOfRule,
  StoredKeepInFrontMinSchema,
  StoredRuleDeliverySchema,
} from '../keep-in-front.js'
import { isSafetyEventKind } from '../safety-event.js'
import { TimelapseRuleInputSchema, TimelapseRulePatchSchema } from '../timelapse-rule.js'

describe('keep in front', () => {
  it('starts at 2 minutes for the doorbell and off for every other kind', () => {
    expect(defaultDelivery('doorbell')).toEqual({ keepInFrontMin: 2 })
    for (const kind of ['reminders', 'digest', 'ready', 'device-report', 'timelapse', 'other'])
      expect(defaultDelivery(kind)).toEqual({ keepInFrontMin: 0 })
  })

  it('takes what the rule says before the default, an explicit 0 included', () => {
    expect(keepInFrontMinOf('doorbell', undefined)).toBe(2)
    expect(keepInFrontMinOf('doorbell', 0)).toBe(0)
    expect(keepInFrontMinOf('digest', 5)).toBe(5)
  })

  it('knows a doorbell rule by its only sensor kind', () => {
    const rule = (delivery: string, ...sensorKinds: string[]) =>
      keepInFrontMinOfRule({ delivery, conditions: { sensorKinds } })
    expect(rule('device-event', 'doorbell')).toBe(2)
    expect(rule('device-event', 'doorbell', 'contact')).toBe(0)
    expect(rule('device-event')).toBe(0)
    expect(rule('immediate', 'doorbell')).toBe(0)
    expect(keepInFrontMinOfRule({ delivery: 'device-event' })).toBe(0)
  })

  it('accepts only the four choices', () => {
    for (const minutes of KEEP_IN_FRONT_MINUTES)
      expect(KeepInFrontMinSchema.parse(minutes)).toBe(minutes)
    for (const wrong of [3, -1, 10, '2', null])
      expect(KeepInFrontMinSchema.safeParse(wrong).success).toBe(false)
  })

  it('reads a stored value it does not know as never chosen', () => {
    for (const minutes of KEEP_IN_FRONT_MINUTES)
      expect(StoredKeepInFrontMinSchema.parse(minutes)).toBe(minutes)
    for (const unknown of [10, '2', null, undefined])
      expect(StoredKeepInFrontMinSchema.parse(unknown)).toBeUndefined()
    expect(StoredRuleDeliverySchema.parse({ keepInFrontMin: 1 })).toEqual({ keepInFrontMin: 1 })
    expect(StoredRuleDeliverySchema.parse({ keepInFrontMin: 10 })).toEqual({})
    for (const unknown of [undefined, null, 'front'])
      expect(StoredRuleDeliverySchema.parse(unknown)).toBeUndefined()
  })

  it('says nothing on a notification of a rule that keeps nothing in front', () => {
    expect(keepInFrontField(0)).toEqual({})
    expect(keepInFrontField(undefined)).toEqual({})
    expect(keepInFrontField(2)).toEqual({ keepInFront: { minutes: 2 } })
  })

  it('counts alarms, smoke, gas, water and alarming sounds as a danger', () => {
    for (const kind of [
      'smoke',
      'flood',
      'gas',
      'carbon-monoxide',
      'tamper',
      'audio-alarm',
      'siren',
      'audio-fire',
      'audio-glass_breaking',
    ])
      expect(isSafetyEventKind(kind), kind).toBe(true)
    for (const kind of ['person', 'doorbell', 'contact', 'audio-dog', 'water'])
      expect(isSafetyEventKind(kind), kind).toBe(false)
  })
})

/** Every contract that carries it: kept by the parse, and still valid without it. */
describe('keep in front on the contracts', () => {
  const save = { kindId: 'k', ownerUserId: null, name: 'n', enabled: true, config: {} }
  const delivery = { keepInFrontMin: 5 as const }

  it('travels on a rule and on its save, beside the name', () => {
    expect(SaveSourceRuleInputSchema.parse({ ...save, delivery }).delivery).toEqual(delivery)
    expect(SaveSourceRuleInputSchema.parse(save)).not.toHaveProperty('delivery')
    expect(
      SaveSourceRuleInputSchema.safeParse({ ...save, delivery: { keepInFrontMin: 3 } }).success,
    ).toBe(false)
    const { ownerUserId: _owner, ...asked } = save
    expect(SaveAppRuleInputSchema.parse({ ...asked, addonId: 'a', delivery }).delivery).toEqual(
      delivery,
    )
    const rule = {
      ...save,
      id: 'r',
      rev: 1,
      targets: { kind: 'ids', ids: [] },
      createdAt: 1,
      updatedAt: 1,
    }
    expect(SourceRuleSchema.parse({ ...rule, delivery }).delivery).toEqual(delivery)
    expect(SourceRuleSchema.parse(rule)).not.toHaveProperty('delivery')
  })

  it('lets a kind say its own default', () => {
    const kind = {
      kindId: 'k',
      label: 'K',
      icon: 'bell',
      level: 'admin',
      cardinality: 'many',
      form: { sections: [] },
      defaults: {},
      canTest: false,
      canCreate: true,
    }
    expect(
      RuleKindSchema.parse({ ...kind, defaultDelivery: { keepInFrontMin: 0 } }).defaultDelivery,
    ).toEqual({ keepInFrontMin: 0 })
    expect(RuleKindSchema.parse(kind)).not.toHaveProperty('defaultDelivery')
  })

  it('travels on a notification and on a raised one', () => {
    const keepInFront = { minutes: 2 }
    const sent = NotificationSchema.parse({ body: 'b', keepInFront, safety: true })
    expect(sent.keepInFront).toEqual(keepInFront)
    expect(sent.safety).toBe(true)
    const raise = {
      occurrenceKey: 'o',
      recipients: [{ kind: 'target', targetId: 't' }],
      title: 't',
      body: 'b',
      keepInFront,
    }
    expect(NotificationRaiseInputSchema.parse(raise).keepInFront).toEqual(keepInFront)
  })

  it('is a field of the rules that do not go through the door, absent when never chosen', () => {
    for (const schema of [NcRuleInputSchema, TimelapseRuleInputSchema])
      expect(Object.keys(schema.shape)).toContain('keepInFrontMin')
    expect(NcRulePatchSchema.parse({ keepInFrontMin: 0 })).toEqual({ keepInFrontMin: 0 })
    expect(TimelapseRulePatchSchema.parse({ keepInFrontMin: 5 })).toEqual({ keepInFrontMin: 5 })
    expect(NcRulePatchSchema.parse({})).toEqual({})
    expect(TimelapseRulePatchSchema.parse({})).toEqual({})
  })
})
