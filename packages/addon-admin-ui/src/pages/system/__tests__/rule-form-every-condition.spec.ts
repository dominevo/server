/**
 * No condition of a rule is lost by opening it in the admin form and saving it. A condition dropped
 * on save WIDENS the rule, and nothing says so. `EVERY` holds one value per key of the schema: a new
 * condition without one here fails the type check and the first test.
 */
import {
  NC_CONDITION_CATALOG,
  NC_SYSTEM_EVENT_FAMILY,
  type NcConditions,
  NcConditionsSchema,
  type NcDelivery,
  NcDeliverySchema,
  type NcRule,
  type NcSystemEventCondition,
  NcSystemEventConditionSchema,
  type NcSystemEventKind,
  NcSystemEventKindSchema,
  systemEventFilterApplies,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildRuleInput, droppedConditions, ruleToForm } from '../notification-rules.helpers'

const EVERY_SYSTEM_FILTER: Required<Omit<NcSystemEventCondition, 'kinds'>> = {
  deviceIds: [1],
  deviceTypes: ['camera'],
  excludeDeviceIds: [2],
  nodeIds: ['node-1'],
  packageNames: ['@example/one'],
  addonEventKinds: ['addon.kind'],
  commandActions: ['switch.off'],
  faultCodes: ['battery-low'],
  faultSeverities: ['error'],
  commandOutcomes: ['ok'],
  commandActorKinds: ['user'],
  consumableLowPercent: 7,
  consumableKeys: ['filter'],
  excludeConsumableKeys: ['brush'],
}

const EVERY: Required<NcConditions> = {
  deviceState: { deviceId: 9, states: ['armed_away'] },
  deviceReading: {
    deviceId: 8,
    cap: 'temperature-sensor',
    fieldPath: 'value',
    operator: 'between',
    value: [1, 5],
  },
  serviceValue: {
    ref: { service: 'weather', value: 'rain' },
    operator: 'eq',
    value: true,
    whenUnknown: 'skip',
  },
  scene: { sceneId: 'scene-1', requiredState: 'diverged', latched: true },
  devices: [1],
  devicesExclude: [2],
  classes: ['person'],
  classesExclude: ['cat'],
  minConfidence: 0,
  zones: { ids: ['z1'], match: 'all' },
  zonesExclude: ['z2'],
  crossing: 'any',
  labelEquals: ['parcel'],
  identities: ['id-1'],
  plates: { values: ['AB123CD'], maxDistance: 0 },
  identitiesExclude: ['id-2'],
  minImportance: 0,
  minDwellSeconds: 0,
  source: 'onboard',
  minLabelConfidence: 0,
  eventTypeTokens: ['press'],
  sensorKinds: ['lock'],
  sensorTransition: 'raised',
  applianceCycle: { minDurationSec: 60 },
  lockUsers: [{ name: 'Person' }],
  lockMethods: ['pin'],
  sensorDwell: { state: 'raised', afterSec: 60 },
  packagePhase: 'both',
  systemEvent: { kinds: ['device-command'], commandActions: ['switch.off'] },
  customZones: [
    {
      kind: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ],
    },
  ],
  occupancy: { zoneId: 'z1', className: 'car', op: '>=', count: 2, sustainSeconds: 0 },
  audio: { labels: ['glass'], dbThreshold: -20, hitPercent: 50, samplingSeconds: 5 },
}

type ConditionKey = keyof typeof NcConditionsSchema.shape

/** A condition that needs another one beside it to be offered at all. */
const BESIDE: Partial<Record<ConditionKey, NcConditions>> = {
  sensorTransition: { sensorKinds: ['contact'] },
  sensorDwell: { sensorKinds: ['contact'] },
  applianceCycle: { sensorKinds: ['appliance-cycle'] },
  lockUsers: { sensorKinds: ['lock'] },
  lockMethods: { sensorKinds: ['lock'] },
}

/** Values that look empty and mean something: they are other rules than the absent key. */
const EMPTY_AND_MEANT: readonly NcConditions[] = [
  { identities: [] },
  { plates: { values: [], maxDistance: 1 } },
]

const keysOf = <S extends object>(shape: S): readonly (keyof S & string)[] =>
  Object.keys(shape).filter((key): key is keyof S & string => key in shape)
const KEYS = keysOf(NcConditionsSchema.shape)
const FILTERS = keysOf(EVERY_SYSTEM_FILTER)

/** An exclusion narrows the kinds its inclusion does; that of devices, only in one family (D636). */
const narrows = (kind: NcSystemEventKind, filter: (typeof FILTERS)[number]): boolean => {
  if (filter === 'excludeDeviceIds')
    return (
      NC_SYSTEM_EVENT_FAMILY[kind] === 'device-events' &&
      systemEventFilterApplies(kind, 'deviceIds')
    )
  if (filter === 'excludeConsumableKeys') return systemEventFilterApplies(kind, 'consumableKeys')
  return systemEventFilterApplies(kind, filter)
}

function stored(delivery: NcDelivery, conditions: NcConditions): NcRule {
  return {
    id: 'r1',
    name: 'every condition',
    enabled: true,
    disabledTargetIds: [],
    delivery,
    conditions,
    targets: [{ targetId: 't1' }],
    media: { image: 'crop' },
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 2,
  }
}

const saved = (delivery: NcDelivery, conditions: NcConditions): NcConditions =>
  buildRuleInput(ruleToForm(stored(delivery, conditions)), undefined, NC_CONDITION_CATALOG)
    .conditions

/** The triggers that evaluate the condition and whose editor does not say that it drops it. */
function triggersOf(key: string, conditions: NcConditions): readonly NcDelivery[] {
  const descriptor = NC_CONDITION_CATALOG.find((d) => d.id === key)
  return NcDeliverySchema.options.filter(
    (delivery) =>
      descriptor?.appliesTo.includes(delivery) === true &&
      droppedConditions(ruleToForm(stored(delivery, conditions))).length === 0,
  )
}

describe('a rule opened in the admin form and saved keeps every condition', () => {
  it('there is a value here for every condition and every system filter of the schema', () => {
    expect(Object.keys(EVERY).toSorted()).toEqual([...KEYS].toSorted())
    expect(['kinds', ...Object.keys(EVERY_SYSTEM_FILTER)].toSorted()).toEqual(
      Object.keys(NcSystemEventConditionSchema.shape).toSorted(),
    )
    expect(NcConditionsSchema.parse(EVERY)).toEqual(EVERY)
  })

  it.each(KEYS)('%s, on every trigger that offers it', (key) => {
    const conditions: NcConditions = { ...BESIDE[key], [key]: EVERY[key] }
    const triggers = triggersOf(key, conditions)
    expect(triggers).not.toEqual([])
    for (const delivery of triggers) {
      expect({ delivery, ...saved(delivery, conditions) }).toEqual({ delivery, ...conditions })
    }
  })

  it.each(FILTERS)('the system filter %s, on every kind it narrows', (filter) => {
    const kinds = NcSystemEventKindSchema.options.filter((kind) => narrows(kind, filter))
    expect(kinds).not.toEqual([])
    for (const kind of kinds) {
      const systemEvent = { kinds: [kind], [filter]: EVERY_SYSTEM_FILTER[filter] }
      expect(saved('system-event', { systemEvent })).toEqual({ systemEvent })
    }
  })

  it.each(EMPTY_AND_MEANT)('%j, on every trigger that offers it', (conditions) => {
    const triggers = triggersOf(Object.keys(conditions)[0] ?? '', conditions)
    expect(triggers).not.toEqual([])
    for (const delivery of triggers) expect(saved(delivery, conditions)).toEqual(conditions)
  })
})
