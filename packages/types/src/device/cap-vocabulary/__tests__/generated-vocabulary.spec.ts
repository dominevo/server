/**
 * The cap vocabulary generated from the caps' declarations (D1050) is the map
 * that used to be hand-written (D920): the fixture is that map, serialised
 * from the last hand-written commit. Same caps, ids, labels, phrases, args,
 * offers, effects, triggers and excuses — and the device caps in the same
 * picker order. The ONLY differences are the steps #524 added on purpose
 * (config methods #517 had left out), listed below: each must exist, and the
 * excuse it replaced must be gone.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { CAP_VOCABULARY } from '../vocabulary.js'

type JsonRecord = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readFixture(): JsonRecord {
  const raw: unknown = JSON.parse(
    readFileSync(new URL('./fixtures/cap-vocabulary-before-524.json', import.meta.url), 'utf8'),
  )
  if (!isRecord(raw)) throw new Error('fixture is not a cap-keyed map')
  return raw
}

const IT = frameworkCatalogLookup('it')

/** A catalog phrase read back as the `{ en, it }` pair the fixture was written with. */
function asPair(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(asPair)
  if (!isRecord(value)) return value
  const key = value['key']
  const en = value['en']
  if (typeof key === 'string' && typeof en === 'string')
    return { en, it: IT('caps', key.replace(/^caps:/, '')) ?? en }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, asPair(v)]))
}

/** The caps of the fixture that are still there. */
function keptOf(before: JsonRecord): string[] {
  return Object.keys(before).filter((cap) => !CAPS_GONE_SINCE_FIXTURE.includes(cap))
}

function asJson(value: unknown): JsonRecord {
  const raw: unknown = asPair(JSON.parse(JSON.stringify(value)))
  if (!isRecord(raw)) throw new Error('not a cap-keyed map')
  return raw
}

/** Actions #524 added after the snapshot, by cap, with the method each calls. */
const ADDED_ACTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  switch: { 'switch.toggle': 'toggle' },
  'media-player': { 'media.key': 'sendKey' },
  control: {
    'select.next': 'next',
    'select.previous': 'previous',
    'select.first': 'first',
    'select.last': 'last',
  },
  ptz: {
    'ptz.savePreset': 'savePreset',
    'ptz.setHomePreset': 'setHomePreset',
    'ptz.captureHomeHere': 'captureHomeHere',
    'ptz.setHomeReturn': 'setHomeReturn',
  },
  'heat-pump-control': {
    'heatPump.circuitOperationMode': 'setCircuitOperationMode',
    'heatPump.circuitHeatCoolMode': 'setCircuitHeatCoolMode',
    'heatPump.circuitSummerWinter': 'setCircuitSummerWinter',
    'heatPump.circuitComfortSetpoint': 'setCircuitComfortSetpoint',
    'heatPump.circuitEcoSetpoint': 'setCircuitEcoSetpoint',
    'heatPump.circuitMaxFlowTemp': 'setCircuitMaxFlowTemp',
    'heatPump.dhwOperationMode': 'setDhwOperationMode',
    'heatPump.dhwTemperatureLevel': 'setDhwTemperatureLevel',
    'heatPump.dhwChargeDuration': 'setDhwChargeDuration',
    'heatPump.extraHotWater': 'startExtraHotWater',
    'heatPump.circuitControlType': 'setCircuitControlType',
    'heatPump.circuitTargetTemp': 'setCircuitTargetTemp',
    'heatPump.dhwLevelTemp': 'setDhwLevelTemp',
  },
  // #784: per-axis fixed angle and sweep ends.
  'fan-control': {
    'fan.horizontalAngle': 'setOscillationAxis',
    'fan.horizontalSweepFrom': 'setOscillationAxis',
    'fan.horizontalSweepTo': 'setOscillationAxis',
    'fan.verticalAngle': 'setOscillationAxis',
    'fan.verticalSweepFrom': 'setOscillationAxis',
    'fan.verticalSweepTo': 'setOscillationAxis',
    // planning#1084: the relative toggle, one kernel action (D1149).
    'fan.oscillateToggle': 'toggleOscillating',
  },
  // planning#1084: relative level actions, one kernel method (D1149).
  brightness: {
    'brightness.step': 'stepBrightness',
    'brightness.up': 'stepBrightness',
    'brightness.down': 'stepBrightness',
  },
}

/** Caps of the fixture that no longer exist. */
const CAPS_GONE_SINCE_FIXTURE: readonly string[] = ['llm-runtime']

/**
 * Caps declared AFTER the fixture was taken (the fixture is a frozen snapshot of
 * the hand-written map, it never grows). Each must be in the generated map; the
 * comparisons against the fixture leave them out.
 */
const CAPS_ADDED_SINCE_FIXTURE: readonly string[] = [
  // planning#1811 (D1351): YouTube in the Media app, and an addon that saves a link into a library.
  'media-link-save',
  'media-youtube',
  // The runner of the automations made in the app; core-blocks alone feeds it (D1339).
  'automation-host',
  // planning#1693 (D1319): the engines of the house, apart from asking a model.
  'ai-engines',
  // The node side of it, `llm-runtime` in the fixture.
  'ai-engine-runtime',
  // planning#1665 (D1294): the changes an assistant proposes and a person confirms.
  'home-change',
  // planning#1665 (D1290): the short questions about a home, for the assistant.
  'home-read',
  // planning#1585 (D1261): films converted on the fly for a player that cannot take them.
  'media-transcode',
  // planning#1504 (D1244): the rules every addon offers, and the one door to them.
  'notification-source',
  'app-rules',
  'calendar-digest-adoption',
  // planning#1348: one typed picker source for devices, actions and notifiers.
  'pickable-entities',
  // planning#1383 (D1205): geocoding and the map provider as system singletons.
  'geocoder',
  'map-provider',
  'site-modes',
  'energy-system',
  // planning#971 (D1165): the live-view link a one-shot grant is exchanged for.
  'live-view-link',
  // planning#1173 (D1171): a notification's camera controls on the share-view pass.
  'camera-controls',
  // planning#1259 (D1187): the protected artifact store.
  'artifacts',
  // planning#1168: the node-streams ticket broker.
  'node-streams',
  // planning#1259 (D1195): post to a notifier group from outside.
  'notification-groups',
  // planning#1344: a person reads their own delivered notifications.
  'notification-own-history',
  // planning#1504 (D1230): the door addons send notifications through.
  'notification-send',
  // planning#1504 (D1237): an answer given in a notification reaches the addon that raised it.
  'notification-answers',
  // planning#1589: the centre asks an addon who may be told about a subject of its own.
  'notification-audience',
  // planning#1520 (D1233): people's apps ask the hub's AI for a text.
  'ai-assist',
  // planning#1364: a phone's calendar widget reads the hub calendars.
  'calendars-read',
  // planning#1660 (D1285): the weather forecast, its sources and the choice of one.
  'weather-forecast-source',
  'weather-forecast',
  'weather-forecast-admin',
  // planning#1662 (D1286): a service declared by an addon, and the door that reads it.
  'service-source',
  'services',
  // planning#1393: create, edit and delete calendar events (feature calendars.edit).
  'calendars-edit',
  // planning#1282 (D1189): device tiles, the hero projected as small cards.
  'device-tiles',
  // planning#1320 (D1197): start a library item on a media-player device.
  'media-cast',
  'weather-station',
  'error',
  'tags',
  'siren',
  'workload',
  // #459 Q2: sleep and resync left `battery` / the device-type badges.
  'low-power-sleep',
  'resync',
  // #599 (D1062): the server-driven state refresh a provider implements per device.
  'device-state-refresh',
  // planning#946: the phone the viewer app registers as a personal device.
  'personal-device-app',
  // planning#1305: the six walkie and call-reply methods a device credential reaches for itself.
  'personal-device-self',
  // planning#972 (D1160): the doorbell press that rings a phone as a call.
  'doorbell-call',
  // planning#507: window contacts a climate is linked to.
  'climate-window',
  // D1079-D1082: a vehicle device and where a device is.
  'location',
  'vehicle',
  // Retention P3: the retention-source catalog a data owner declares.
  'retention-source',
  // D1124: the connection kinds an addon declares of the address palette.
  'address-role-source',
  // D1096: the apps a shell lists, and the per-provider source the aggregator reads.
  'app-source',
  'apps',
  // D1103: the cluster's day/night authority (sun or a light sensor).
  'daylight-phase',
  // planning#719 P1: the central jobs ledger and the per-addon source it reads.
  'jobs',
  'job-source',
  // D1120 (planning#863): the media library a viewer browses and plays.
  'media-library',
  // planning#375 / #747: the AI draft actions an addon offers.
  'ai-actions',
  // planning#858 P1: per-route egress (VPN / proxy) served by local-network.
  'egress-routes',
  // planning#921 (D1132): the feature catalog and the per-role feature overrides.
  'permissions',
  // planning#946: the generic sharing of a resource with users.
  'sharing',
  'dashboards',
  // planning#946: named places with a radius, served by the orchestrator.
  'places',
  // planning#966 (D1156): Net tools — the host registry, its files and the node-side connector.
  'net-hosts',
  'net-files',
  'net-reach',
  // #1130: the IR code library (Flipper-IRDB, SmartIR) for the remote editor.
  'ir-library',
  // planning#1234 (D1182): a lock's users and their credentials.
  'lock-credentials',
  // planning#1234 (D1182): temporary guest PINs on a lock.
  'lock-guest-access',
  // planning#1240 (D1183): one audit record, merged on read from the owners' rows.
  'audit-source',
  'audit',
  // planning#1340: the per-device command map of a media player (overrides, sources, power style).
  'media-player-commands',
]

/**
 * Method excuses that LEFT a cap after the snapshot, by cap: #459 Q2 moved the
 * camera wake off `battery` onto `low-power-sleep` (as `wakeUp`). The
 * comparison puts the fixture's excuse back.
 */
const MOVED_EXCUSES: Readonly<Record<string, readonly string[]>> = {
  battery: ['wakeForStream'],
}

/** The entry with the moved-away method excuses restored from the fixture. */
function withMovedExcusesRestored(cap: string, entry: unknown, before: unknown): unknown {
  const methods = MOVED_EXCUSES[cap]
  if (methods === undefined || !isRecord(entry)) return entry
  const restored = Object.fromEntries(
    Object.entries(excusesOf(before)).filter(([method]) => methods.includes(method)),
  )
  return { ...entry, notOperatorFacing: { ...excusesOf(entry), ...restored } }
}

function actionsOf(entry: unknown): readonly JsonRecord[] {
  const actions = isRecord(entry) ? entry['actions'] : undefined
  return Array.isArray(actions) ? actions.filter(isRecord) : []
}

function excusesOf(entry: unknown): JsonRecord {
  const excuses = isRecord(entry) ? entry['notOperatorFacing'] : undefined
  return isRecord(excuses) ? excuses : {}
}

/**
 * State entries (`state[].field`) declared after the snapshot, by cap. The
 * comparison leaves them out; the last spec requires each to be present.
 */
const ADDED_STATE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  // The cell's charge state, beside the existing charging source (2026-11-20).
  battery: ['chargeState'],
  // `updateAvailable`, the predicate's answer, beside the device-capability flag `updatable` (planning#252).
  update: ['updateAvailable'],
}

function stateOf(entry: unknown): readonly JsonRecord[] {
  const state = isRecord(entry) ? entry['state'] : undefined
  return Array.isArray(state) ? state.filter(isRecord) : []
}

/**
 * Choice values added to an existing state field after the snapshot, by cap
 * and field. The comparison leaves them out; a spec requires each to be present.
 */
const ADDED_STATE_OPTIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  // Thread and Zigbee links, with the parent device (planning#856, 2026-12-01).
  'network-link': { type: ['thread', 'zigbee'] },
}

function optionValuesOf(state: JsonRecord): readonly string[] {
  const options = state['values']
  return Array.isArray(options) ? options.filter(isRecord).map((o) => String(o['value'])) : []
}

/** A state entry with the listed added choice values taken out. */
function withoutAddedOptions(cap: string, state: JsonRecord): JsonRecord {
  const values = ADDED_STATE_OPTIONS[cap]?.[String(state['field'])]
  const options = state['values']
  if (values === undefined || !Array.isArray(options)) return state
  return {
    ...state,
    values: options.filter((o) => !(isRecord(o) && values.includes(String(o['value'])))),
  }
}

function withoutAddedState(cap: string, entry: unknown): unknown {
  const fields = ADDED_STATE_FIELDS[cap] ?? []
  if (!isRecord(entry) || (fields.length === 0 && ADDED_STATE_OPTIONS[cap] === undefined)) {
    return entry
  }
  return {
    ...entry,
    state: stateOf(entry)
      .filter((s) => !fields.includes(String(s['field'])))
      .map((s) => withoutAddedOptions(cap, s)),
  }
}

/** Role overrides (`overrides.byRole`) added after the snapshot, by cap. */
const ADDED_ROLE_OVERRIDES: Readonly<Record<string, readonly string[]>> = {
  switch: ['poe-port'],
}

function roleOverridesOf(entry: unknown): JsonRecord {
  const overrides = isRecord(entry) ? entry['overrides'] : undefined
  const byRole = isRecord(overrides) ? overrides['byRole'] : undefined
  return isRecord(byRole) ? byRole : {}
}

/** The entry with the listed role overrides taken out. */
function withoutAddedRoles(cap: string, entry: unknown): unknown {
  const roles = ADDED_ROLE_OVERRIDES[cap]
  if (roles === undefined || !isRecord(entry) || !isRecord(entry['overrides'])) return entry
  const byRole = Object.fromEntries(
    Object.entries(roleOverridesOf(entry)).filter(([role]) => !roles.includes(role)),
  )
  return { ...entry, overrides: { ...entry['overrides'], byRole } }
}

/** Methods declared after the snapshot with an excuse (`notOperatorFacing`), by cap. */
const ADDED_EXCUSES: Readonly<Record<string, readonly string[]>> = {
  switch: ['powerCycle'],
  'timed-run': ['setSettings', 'runFor', 'turnOnFor', 'releaseOff'],
  'pipeline-analytics': ['setTrackFavourite'],
}

/** The entry with the listed method excuses taken out. */
function withoutAddedExcuses(cap: string, entry: unknown): unknown {
  const methods = ADDED_EXCUSES[cap]
  if (methods === undefined || !isRecord(entry)) return entry
  const excuses = Object.fromEntries(
    Object.entries(excusesOf(entry)).filter(([method]) => !methods.includes(method)),
  )
  const { notOperatorFacing: _n, ...rest } = entry
  return {
    ...rest,
    ...(Object.keys(excuses).length > 0 ? { notOperatorFacing: excuses } : {}),
  }
}

/**
 * Events declared after the snapshot with an excuse (`events.<name>.notOperatorFacing`),
 * by cap. The comparison leaves them out; a spec requires each to be present,
 * excused, and nothing else.
 */
const ADDED_EVENT_EXCUSES: Readonly<Record<string, readonly string[]>> = {
  // planning#1123: the heard sound is judged by the automation audio trigger, not offered bare.
  'pipeline-analytics': ['onAudioHeard'],
}

function eventsOf(entry: unknown): JsonRecord {
  const events = isRecord(entry) ? entry['events'] : undefined
  return isRecord(events) ? events : {}
}

/** The entry with the listed excused events taken out. */
function withoutAddedEventExcuses(cap: string, entry: unknown): unknown {
  const names = ADDED_EVENT_EXCUSES[cap]
  if (names === undefined || !isRecord(entry) || !isRecord(entry['events'])) return entry
  const events = Object.fromEntries(
    Object.entries(eventsOf(entry)).filter(([name]) => !names.includes(name)),
  )
  return { ...entry, events }
}

/** Actions whose `offeredWhen` gate was declared after the snapshot (D1058), by cap. */
const ADDED_OFFERED_WHEN: Readonly<Record<string, readonly string[]>> = {
  switch: ['switch.on', 'switch.off'],
  'power-source': ['powerSource.on', 'powerSource.off'],
}

/** The entry with the listed actions' `offeredWhen` gate taken out. */
function withoutAddedOfferedWhen(cap: string, entry: unknown): unknown {
  const ids = ADDED_OFFERED_WHEN[cap]
  if (ids === undefined || !isRecord(entry)) return entry
  const actions = actionsOf(entry).map((action) => {
    if (!ids.includes(String(action['id']))) return action
    const { offeredWhen: _o, ...rest } = action
    return rest
  })
  return { ...entry, actions }
}

/**
 * What a command leads to, declared after the snapshot (D1061): every action's
 * `sideEffects`, and the `effect` of the listed actions, by cap.
 */
const ADDED_EFFECTS: Readonly<Record<string, readonly string[]>> = {
  'fan-control': ['fan.preset'],
  'climate-control': ['climate.targetRange', 'climate.fanMode', 'climate.preset'],
  'media-player': [
    'media.play',
    'media.pause',
    'media.volume',
    'media.mute',
    'media.unmute',
    'media.shuffleOn',
    'media.shuffleOff',
    'media.repeat',
    'media.source',
  ],
  'pet-feeder': [
    'petFeeder.childLockOn',
    'petFeeder.childLockOff',
    'petFeeder.lightOn',
    'petFeeder.lightOff',
    'petFeeder.feedSoundOn',
    'petFeeder.feedSoundOff',
    'petFeeder.volume',
  ],
  'pet-fountain': ['petFountain.pumpOn', 'petFountain.pumpOff'],
  'pump-cycle': ['pumpCycle.on', 'pumpCycle.off', 'pumpCycle.onMinutes', 'pumpCycle.offMinutes'],
  'script-runner': ['script.stop'],
  'automation-control': ['haAutomation.enable', 'haAutomation.disable'],
}

/** The entry with the D1061 effects and holds taken out. */
function withoutAddedEffects(cap: string, entry: unknown): unknown {
  if (!isRecord(entry) || !Array.isArray(entry['actions'])) return entry
  const ids = ADDED_EFFECTS[cap] ?? []
  const actions = actionsOf(entry).map((action) => {
    const { sideEffects: _s, hold: _h, ...withoutSide } = action
    if (!ids.includes(String(action['id']))) return withoutSide
    const { effect: _e, ...rest } = withoutSide
    return rest
  })
  return { ...entry, actions }
}

/** The current entry with #524's additions taken out, and their excuses put back. */
function withoutAdditions(cap: string, current: unknown, before: unknown): unknown {
  const entry = withMovedExcusesRestored(
    cap,
    withoutAddedEffects(
      cap,
      withoutAddedOfferedWhen(
        cap,
        withoutAddedEventExcuses(
          cap,
          withoutAddedExcuses(cap, withoutAddedRoles(cap, withoutAddedState(cap, current))),
        ),
      ),
    ),
    before,
  )
  const added = ADDED_ACTIONS[cap]
  if (added === undefined || !isRecord(entry)) return entry
  const kept = actionsOf(entry).filter((a) => !(String(a['id']) in added))
  const restored = Object.fromEntries(
    Object.entries(excusesOf(before)).filter(([method]) => Object.values(added).includes(method)),
  )
  const excuses = { ...excusesOf(entry), ...restored }
  const { actions: _a, notOperatorFacing: _n, ...rest } = entry
  return {
    ...rest,
    ...(kept.length > 0 ? { actions: kept } : {}),
    ...(Object.keys(excuses).length > 0 ? { notOperatorFacing: excuses } : {}),
  }
}

/** The entry without the words of the commands no menu offers (D1315), added after the snapshot. */
function withoutSpoken(entry: unknown): unknown {
  if (!isRecord(entry)) return entry
  const { spokenCommands: _s, ...rest } = entry
  return rest
}

/** Actions the snapshot has and the vocabulary no longer offers, by cap (D1315: one "Turn on"). */
const REMOVED_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  'timed-run': ['timedRun.runForMinutes', 'timedRun.runForSeconds'],
}

/** The snapshot's entry with the listed removals taken out. */
function withoutRemovals(cap: string, entry: unknown): unknown {
  const removed = REMOVED_ACTIONS[cap]
  if (removed === undefined || !isRecord(entry)) return entry
  const kept = actionsOf(entry).filter((a) => !removed.includes(String(a['id'])))
  const { actions: _a, ...rest } = entry
  return { ...rest, ...(kept.length > 0 ? { actions: kept } : {}) }
}

function deviceCaps(map: JsonRecord): readonly string[] {
  return Object.entries(map)
    .filter(([, entry]) => isRecord(entry) && entry['scope'] === 'device')
    .map(([cap]) => cap)
}

describe('the generated cap vocabulary', () => {
  const before = readFixture()
  const now = asJson(CAP_VOCABULARY)

  it('has exactly the caps the hand-written map had', () => {
    const generated = Object.keys(now).filter((cap) => !CAPS_ADDED_SINCE_FIXTURE.includes(cap))
    expect(generated.toSorted()).toEqual(keptOf(before).toSorted())
    for (const cap of CAPS_GONE_SINCE_FIXTURE) expect(now[cap], cap).toBeUndefined()
    for (const cap of CAPS_ADDED_SINCE_FIXTURE) expect(now[cap], cap).toBeDefined()
  })

  it('is, cap by cap, the hand-written entry — apart from the listed additions', () => {
    for (const cap of keptOf(before)) {
      expect({
        cap,
        entry: withoutSpoken(withoutAdditions(cap, now[cap], before[cap])),
      }).toEqual({
        cap,
        entry: withoutRemovals(cap, before[cap]),
      })
    }
  })

  it('offers none of the removed actions', () => {
    for (const [cap, ids] of Object.entries(REMOVED_ACTIONS)) {
      const offered = actionsOf(now[cap]).map((a) => String(a['id']))
      expect(offered.filter((id) => ids.includes(id))).toEqual([])
    }
  })

  it('carries every listed added choice value', () => {
    for (const [cap, byField] of Object.entries(ADDED_STATE_OPTIONS)) {
      for (const [field, values] of Object.entries(byField)) {
        const state = stateOf(now[cap]).find((s) => String(s['field']) === field)
        const present = state === undefined ? [] : optionValuesOf(state)
        for (const value of values)
          expect({
            cap,
            field,
            value,
            present: present.includes(value),
          }).toEqual({
            cap,
            field,
            value,
            present: true,
          })
      }
    }
  })

  it('carries every listed state addition', () => {
    for (const [cap, fields] of Object.entries(ADDED_STATE_FIELDS)) {
      const present = stateOf(now[cap]).map((s) => String(s['field']))
      for (const field of fields)
        expect({ cap, field, present: present.includes(field) }).toEqual({
          cap,
          field,
          present: true,
        })
    }
  })

  it('carries every listed addition, calling its method, with no excuse left on that method', () => {
    for (const [cap, added] of Object.entries(ADDED_ACTIONS)) {
      const byId = new Map(actionsOf(now[cap]).map((a) => [String(a['id']), a['method']]))
      for (const [id, method] of Object.entries(added)) {
        expect({ cap, id, method: byId.get(id) }).toEqual({ cap, id, method })
        expect({ cap, method, excuse: excusesOf(now[cap])[method] }).toEqual({
          cap,
          method,
          excuse: undefined,
        })
      }
    }
  })

  it('carries every listed excused event, as an excuse and nothing an operator could pick', () => {
    for (const [cap, names] of Object.entries(ADDED_EVENT_EXCUSES)) {
      for (const name of names) {
        const event = eventsOf(now[cap])[name]
        expect({
          cap,
          name,
          keys: isRecord(event) ? Object.keys(event) : null,
        }).toEqual({
          cap,
          name,
          keys: ['notOperatorFacing'],
        })
        expect({ cap, name, inFixture: name in eventsOf(before[cap]) }).toEqual({
          cap,
          name,
          inFixture: false,
        })
      }
    }
  })

  it('carries every listed role override', () => {
    for (const [cap, roles] of Object.entries(ADDED_ROLE_OVERRIDES)) {
      for (const role of roles)
        expect(roleOverridesOf(now[cap])[role], `${cap} ${role}`).toBeDefined()
    }
  })

  it('draws the device caps in the hand-written picker order', () => {
    expect(deviceCaps(now).filter((cap) => !CAPS_ADDED_SINCE_FIXTURE.includes(cap))).toEqual(
      deviceCaps(before),
    )
  })
})
