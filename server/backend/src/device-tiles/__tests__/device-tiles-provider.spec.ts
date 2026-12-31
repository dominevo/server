import { createHash } from 'node:crypto'
/**
 * `device-tiles` provider (planning#1282): who may see and run a tile. The hero is a fake that
 * answers tiles and calls; what is under test is every gate the provider owns.
 */
import type {
  CapCaller,
  ReadValueItem,
  DeviceTile,
  HelperSpec,
  IScopedLogger,
  LinkedDevice,
  TileRequest,
  UserScope,
} from '@dominevo/types'
import type { HeroTileChoiceOptions, TileChoice, TileChoicePatch } from '@dominevo/types'
import {
  deviceTilesCapability,
  DeviceType,
  TileRunResultSchema,
  WidgetDesignSchema,
  englishLookup,
  userError,
  widgetDesignBoundsViolation,
} from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ActionsPort,
  DeviceListPort,
  DeviceManagerPort,
  ShownDeviceInfo,
} from '../../camera-controls/linked-set.js'
import {
  createDeviceTilesProvider,
  revisionOf,
  tileShownByDefault,
  type HeroTilesPort,
} from '../device-tiles-provider.js'
import { NO_HEALTH_PORTS } from './no-health-ports.js'
import { createGridPresets } from '../grid-presets.js'
import type { WidgetReader, WidgetWatchTap } from '../widget-watch/widget-watch.js'
import { createWidgetLibrary } from '../widget-library.js'
import { agentFromPrincipal, type AuthenticatedAgent } from '../../api/trpc/trpc.context.js'
import { credentialWorld } from '../../auth/__tests__/device-credential-world.js'
import {
  buildMountedCapRouterForTest,
  invokeProcedure,
  makeCtx,
  makeUser,
} from '../../__tests__/cap-routers/harness.js'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'

const CAMERA = 10
const LOCK = 30
const SWITCH = 31
const HIDDEN = 32
const STRANGER = 40
const OWNED_BY_OTHER = 34
const SENSOR = 35
const THERMOSTAT = 36
const AC = 60
const AC_CLIMATE = 61
const AC_SWITCH = 62
const EMPTY_BOX = 63
const MIXED = 64
const MIXED_CAM = 65
const HOST = 5876
const HOST_PORT = 5878
const NVR = 5880
const NVR_CHILD = 5881
const CAM_HOST = 5890
const CAM_LIGHT = 5891
const MIXED_SWITCH = 66
const NO_AREA = 67
const NO_AREA_CHILD = 68
const GROUP = 70
const GONE = 71
const CALLER: CapCaller = { userId: 'u-alice', isAdmin: false }
const PHONE: CapCaller = { ...CALLER, deviceBinding: 7 }

const grant = (deviceId: number) => ({ kind: 'device' as const, deviceId })

// A person's grants decide alone (D1130): a covered device is seen and run.
const SCOPE: UserScope = {
  type: 'grants',
  items: [
    LOCK,
    SWITCH,
    STRANGER,
    SENSOR,
    THERMOSTAT,
    CAMERA,
    AC,
    AC_CLIMATE,
    AC_SWITCH,
    EMPTY_BOX,
    MIXED,
    MIXED_CAM,
    MIXED_SWITCH,
    NO_AREA,
    NO_AREA_CHILD,
    HOST,
    HOST_PORT,
    NVR,
    NVR_CHILD,
    CAM_HOST,
    CAM_LIGHT,
    GROUP,
  ].map((deviceId) => ({
    kind: 'device' as const,
    deviceId,
  })),
}
// A legacy row set: the hero may be read on those devices, but nothing is run.
const VIEW_ONLY: readonly UserScope[] = [
  { type: 'capability', target: 'hero-layout', access: ['view'] },
  {
    type: 'device',
    selector: { kind: 'ids', ids: [LOCK, SWITCH, STRANGER, SENSOR, CAMERA] },
    access: ['view'],
  },
]

const OWNERSHIP: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'device',
  getLocation: () => null,
  getOwner: (id) => (id === OWNED_BY_OTHER ? 'u-bob' : null),
  getGrantees: () => [],
}

function tileOf(ref: TileRequest['ref'], authority: number, over: Partial<DeviceTile>): DeviceTile {
  const text = { key: 'k', params: {}, text: 't' }
  return {
    v: 1,
    ref,
    authority,
    kind: 'switch',
    role: 'plug',
    shape: 'square',
    state: 'off',
    tone: 'muted',
    animation: 'none',
    glyph: 'switch.plug',
    icon: 'lock',
    iconOverridden: false,
    name: 'n',
    stateText: text,
    value: null,
    stateAssumed: false,
    primary: null,
    primaryGated: false,
    secondary: [],
    guarded: false,
    talk: false,
    at: 100,
    ...over,
  }
}

type TileCallResolution = Awaited<ReturnType<HeroTilesPort['resolveTileCall']>>

interface Opts {
  readonly subject?: { isAdmin: boolean; scopes: UserScope[] } | null
  readonly lockState?: string
  /** The SWITCH detail carries a fan's oscillation axis and its single flag (planning#1407). */
  readonly oscillation?: boolean
  /** What the fan provider answers to `setOscillationAxis` (planning#1407). */
  readonly axisAnswer?: unknown
  readonly callRefusal?: 'stale' | 'invalid-value' | 'unavailable'
  readonly commandThrows?: boolean | Error
  /** The device accepts a command and still shows its old state (a read in the same ms). */
  readonly commandIgnored?: boolean
  /** The lock starts unlocked, the switch starts on. */
  readonly startUnlocked?: boolean
  readonly startOn?: boolean
  /** What the read model says of a SWITCH tile, over the fake's own state and primary. */
  readonly switchTile?: Partial<DeviceTile>
  /** The cap call each action of a device resolves to; absent = the model's one primary. */
  readonly callOf?: Readonly<Record<string, { cap: string; method: string }>>
  /**
   * The call behind `start`, which only a tile led by an own choice of `start` offers; that tile
   * offers no other action then, as the real projection does. Absent = no call is known for it.
   */
  readonly startCall?: { cap: string; method: string }
  /** What the hero answers about the choice, over the fake's own options. */
  readonly choiceOptions?: Partial<HeroTileChoiceOptions>
  readonly tileAt?: number
  /** A container with two children, and one with none, in the device list. */
  readonly containers?: boolean
  /** The child the operator chose for the container. */
  readonly containerPick?: string
  /** Containers with a camera child, and one without an area whose children have one. */
  readonly mixed?: boolean
  /** A host of a non-container type (a switch) with a port child, and a role-less child of an NVR. */
  readonly hosts?: boolean
  /** A primary-child pick still stored on the host, from when it was a container. */
  readonly hostPick?: string
  /** GROUP is a composed device publishing `group-status`; its block lists `members`. */
  readonly group?: {
    readonly members: readonly number[]
    /** The block read fails, or answers no block. */
    readonly read?: 'throws' | 'missing'
    /** A composition that reports like a group and is not one. */
    readonly helper?: 'statistic'
  }
  /** The widget watch the provider reports each read to. */
  readonly watch?: WidgetWatchTap
  /** Which add-on each device comes from, and the add-on names (`null` = they cannot be read). */
  readonly addons?: {
    readonly of: Readonly<Record<number, string>>
    readonly names: Readonly<Record<string, string>> | null
  }
}

const TEXT = (text: string) => ({ key: text, params: {}, text })
const CHOICE_OPTIONS: HeroTileChoiceOptions = {
  deviceId: 0,
  stored: null,
  stale: [],
  values: [{ key: 'measurement:power', label: TEXT('Power'), display: TEXT('12 W') }],
  controls: [
    { id: 'turnOn', kind: 'toggle', label: TEXT('Switch'), slots: ['primary'] },
    { id: 'setLevel', kind: 'stepper', label: TEXT('Level'), slots: ['secondary'] },
    { id: 'setMode', kind: 'modes', label: TEXT('Mode'), slots: ['secondary'] },
    { id: 'setSpeed', kind: 'stepper', label: TEXT('Speed'), slots: ['secondary'] },
  ],
  automatic: { value: null, primaryControl: null, secondaryControls: [] },
  controlCalls: [
    { id: 'turnOn', calls: [{ cap: 'switch', method: 'toggle' }] },
    { id: 'setLevel', calls: [{ cap: 'lock-control', method: 'lock' }] },
    { id: 'setMode', calls: [{ cap: 'switch', method: 'toggle' }] },
    { id: 'setSpeed', calls: [{ cap: 'lock-control', method: 'lock' }] },
  ],
}

const OSCILLATION_AXIS = {
  axis: 'horizontal' as const,
  label: { key: 'k', params: {}, text: 'Horizontal' },
  icon: 'move-horizontal' as const,
  oscillating: true,
  sweepFrom: -45,
  sweepTo: 45,
  angle: null,
  min: -75,
  max: 75,
  step: 5,
  minSpan: 30,
  spanOptions: [60, 90],
  toggle: null,
  spans: null,
  from: null,
  to: null,
  fixed: null,
}

function world(opts: Opts = {}) {
  const ran: { cap: string; method: string; input: unknown }[] = []
  const actionRuns: { actionId: string; deviceId: number }[] = []
  const heroItems: TileRequest[][] = []
  /** Whose choice each hero read named, per method. */
  const heroChoiceFrom: {
    method: string
    deviceId: number
    choiceFrom: number | undefined
    ownChoice?: TileChoice | undefined
  }[] = []
  const tileChoiceWrites: { deviceId: number; tileChoice: TileChoice | null }[] = []
  const heroActuate: (boolean | undefined)[] = []
  /** The caller each detail read carried (the Where row of a personal device is decided on it). */
  const heroCallers: unknown[] = []
  // What a test changes between two reads of the same world.
  const state = {
    unlinked: new Set<number>(),
    scopes: undefined as UserScope[] | undefined,
    actionName: 'Lights',
    stamp: 5,
    level: 40,
    deviceName: null as string | null,
    locked: opts.startUnlocked !== true,
    on: opts.startOn === true,
    /** The status each device answers per cap; absent = the cap answered nothing (`null`). */
    status: {} as Record<number, Record<string, unknown>>,
    statusThrows: false,
    /** The read of a device or of the role defaults that never answers. */
    hangs: null as 'getDevice' | 'getRoleDisplayDefaults' | null,
    detailThrows: new Set<number>(),
    groupMembers: opts.group?.members ?? [],
    roleDefaults: {} as Record<string, { unit?: string; precision?: number }>,
  }
  let clock = 1000
  const primaryIdOf = (deviceId: number): 'lock' | 'unlock' | 'turnOn' | 'turnOff' =>
    deviceId === LOCK ? (state.locked ? 'unlock' : 'lock') : state.on ? 'turnOff' : 'turnOn'
  const logs: { message: string; tags: unknown; meta?: unknown }[] = []
  const debugLogs: { message: string; tags: unknown; meta?: unknown }[] = []
  const infos: Record<number, ShownDeviceInfo> = {
    [LOCK]: { features: [], disabled: false, type: 'lock' },
    [SWITCH]: { features: [], disabled: false, type: 'switch' },
    [HIDDEN]: {
      features: [],
      disabled: false,
      type: 'switch',
      display: { hidden: true },
    },
    [STRANGER]: { features: [], disabled: false, type: 'switch' },
    [OWNED_BY_OTHER]: { features: [], disabled: false, type: 'switch' },
    [THERMOSTAT]: {
      features: [],
      disabled: false,
      type: 'sensor',
      role: 'thermostat',
    },
    [SENSOR]: {
      features: [],
      disabled: false,
      type: 'sensor',
      display: { unit: '°F', precision: 1 },
    },
    [AC]: { features: [], disabled: false, type: 'container' },
    [AC_CLIMATE]: {
      features: [],
      disabled: false,
      type: 'climate',
      parentDeviceId: AC,
    },
    [AC_SWITCH]: {
      features: [],
      disabled: false,
      type: 'switch',
      parentDeviceId: AC,
    },
    [EMPTY_BOX]: { features: [], disabled: false, type: 'container' },
  }
  const bound: Record<number, string[]> = {
    [LOCK]: ['lock-control'],
    [SWITCH]: ['switch'],
    [HIDDEN]: ['switch'],
    [STRANGER]: ['switch'],
    [OWNED_BY_OTHER]: ['switch'],
    [SENSOR]: ['battery', 'numeric-sensor', 'device-export'],
    [THERMOSTAT]: ['numeric-sensor'],
  }
  const link = (id: number, name: string): LinkedDevice => ({
    deviceId: id,
    name,
    location: null,
    features: [],
  })
  const deviceManager: DeviceManagerPort = {
    getLinkedDevices: async ({ deviceId }) => ({
      devices:
        deviceId === CAMERA
          ? [
              link(LOCK, 'Front door'),
              link(SWITCH, 'Porch'),
              link(HIDDEN, 'Secret'),
              link(OWNED_BY_OTHER, 'Bob lamp'),
              link(SENSOR, 'Sensor'),
            ].filter((l) => !state.unlinked.has(l.deviceId))
          : [link(STRANGER, 'Elsewhere')],
    }),
    getDevice: async ({ deviceId }) =>
      state.hangs === 'getDevice' ? new Promise<never>(() => undefined) : (infos[deviceId] ?? null),
    setTileChoice: async ({ deviceId, tileChoice }) => {
      const info = infos[deviceId]
      if (info !== undefined) infos[deviceId] = { ...info, tileChoice: tileChoice ?? undefined }
      tileChoiceWrites.push({ deviceId, tileChoice })
    },
    getRoleDisplayDefaults: async () =>
      state.hangs === 'getRoleDisplayDefaults'
        ? new Promise<never>(() => undefined)
        : { defaults: state.roleDefaults },
    getBindings: async ({ deviceId }) => ({
      entries: (bound[deviceId] ?? []).map((capName) => ({ capName })),
    }),
    getBindingsBatch: async ({ deviceIds }) =>
      deviceIds.map((deviceId) => ({
        deviceId,
        entries: (bound[deviceId] ?? []).map((capName) => ({ capName })),
      })),
    getDeviceStatusAggregate: async () => ({}),
    getDeviceStatusAggregateBatch: async ({ deviceIds, caps }) => {
      if (state.statusThrows) throw new Error('offline')
      return Object.fromEntries(
        deviceIds.map((id) => [
          String(id),
          Object.fromEntries(caps.map((cap) => [cap, state.status[id]?.[cap] ?? null])),
        ]),
      )
    },
    getWireableFields: async () => ({
      caps: [
        {
          cap: 'battery',
          fields: [{ path: 'level', quantity: 'percentage' as const }],
        },
        {
          cap: 'numeric-sensor',
          fields: [{ path: 'value', quantity: 'temperature' as const }, { path: 'label' }],
        },
      ],
    }),
  }
  const deviceList: DeviceListPort = {
    listAreas: async () => [
      { id: 'a-yard', name: 'Yard', icon: 'tree-pine', parentId: null },
      { id: 'a-shed', name: 'Shed', parentId: 'a-yard' },
    ],
    listAll: async () => [
      {
        id: CAMERA,
        name: 'Cam',
        isCamera: true,
        disabled: false,
        areaId: 'a-yard',
      },
      {
        id: LOCK,
        name: 'Door',
        isCamera: false,
        disabled: false,
        areaId: 'a-yard',
      },
      {
        id: SWITCH,
        name: 'Porch',
        isCamera: false,
        disabled: false,
        areaId: 'a-shed',
      },
      {
        id: HIDDEN,
        name: 'Secret',
        isCamera: false,
        disabled: false,
        areaId: 'a-yard',
        display: { hidden: true },
      },
      {
        id: OWNED_BY_OTHER,
        name: 'Bob',
        isCamera: false,
        disabled: false,
        areaId: 'a-yard',
      },
      {
        id: 99,
        name: 'Off',
        isCamera: false,
        disabled: true,
        areaId: 'a-yard',
      },
      { id: 98, name: 'Loose', isCamera: false, disabled: false, areaId: null },
      ...(opts.containers === true
        ? [
            {
              id: AC,
              name: 'Air conditioner',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'container',
              stableId: 'ac',
              ...(opts.containerPick === undefined
                ? {}
                : { primaryChildEntityId: opts.containerPick }),
            },
            // The switch is listed BEFORE the climate: the rule, not the order, picks.
            {
              id: AC_SWITCH,
              name: 'X-fan',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'switch',
              parentDeviceId: AC,
              groupParentId: AC,
              stableId: 'ac-xfan',
            },
            {
              id: AC_CLIMATE,
              name: 'Climate',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'climate',
              parentDeviceId: AC,
              groupParentId: AC,
              stableId: 'ac-climate',
            },
            {
              id: EMPTY_BOX,
              name: 'Empty',
              isCamera: false,
              disabled: false,
              areaId: null,
              type: 'container',
              stableId: 'box',
            },
          ]
        : []),
      ...(opts.hosts === true
        ? [
            {
              id: HOST,
              name: 'Switch 8',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'workload',
              stableId: 'host',
              ...(opts.hostPick === undefined ? {} : { primaryChildEntityId: opts.hostPick }),
            },
            {
              id: HOST_PORT,
              name: 'Port 2',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'switch',
              role: 'poe-port',
              parentDeviceId: HOST,
              groupParentId: HOST,
              stableId: 'host-p2',
            },
            {
              id: NVR,
              name: 'Recorder',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'nvr',
              stableId: 'nvr',
            },
            {
              id: NVR_CHILD,
              name: 'Recorder channel',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'switch',
              parentDeviceId: NVR,
              groupParentId: null,
              stableId: 'nvr-ch',
            },
            {
              id: CAM_HOST,
              name: 'Gate camera',
              isCamera: true,
              disabled: false,
              areaId: 'a-yard',
              type: 'camera',
              stableId: 'gate',
            },
            {
              id: CAM_LIGHT,
              name: 'Gate light',
              isCamera: false,
              disabled: false,
              areaId: 'a-yard',
              type: 'light',
              role: 'floodlight',
              parentDeviceId: CAM_HOST,
              groupParentId: CAM_HOST,
              stableId: 'gate-light',
            },
          ]
        : []),
      ...(opts.mixed === true
        ? [
            {
              id: MIXED,
              name: 'Doorbell box',
              isCamera: false,
              disabled: false,
              areaId: 'a-yard',
              type: 'container',
              stableId: 'mx',
            },
            {
              id: MIXED_CAM,
              name: 'Doorbell cam',
              isCamera: true,
              disabled: false,
              areaId: 'a-yard',
              type: 'camera',
              parentDeviceId: MIXED,
              groupParentId: MIXED,
              stableId: 'mx-cam',
            },
            {
              id: MIXED_SWITCH,
              name: 'Chime',
              isCamera: false,
              disabled: false,
              areaId: 'a-yard',
              type: 'switch',
              parentDeviceId: MIXED,
              groupParentId: MIXED,
              stableId: 'mx-chime',
            },
            {
              id: NO_AREA,
              name: 'Heater',
              isCamera: false,
              disabled: false,
              areaId: null,
              type: 'container',
              stableId: 'na',
            },
            {
              id: NO_AREA_CHILD,
              name: 'Heater switch',
              isCamera: false,
              disabled: false,
              areaId: 'a-shed',
              type: 'switch',
              parentDeviceId: NO_AREA,
              groupParentId: NO_AREA,
              stableId: 'na-sw',
            },
          ]
        : []),
    ],
  }
  const actions: ActionsPort = {
    listForCamera: async ({ deviceId }) =>
      deviceId === CAMERA
        ? [{ id: 'a-light', name: state.actionName }]
        : [{ id: 'a-gate', name: 'Gate' }],
    getLinks: async () => ({
      notificationHiddenActionIds: [],
      updatedAt: state.stamp,
    }),
    run: async ({ actionId, deviceId }) => {
      actionRuns.push({ actionId, deviceId })
      return { outcome: 'ran', runId: 'r1' }
    },
  }
  const hero: HeroTilesPort = {
    getTiles: async ({ items, canActuate }) => {
      heroItems.push([...items])
      heroActuate.push(canActuate)
      return items.map((item) =>
        tileOf(item.ref, item.authority, {
          // A device tile is stamped by its last state change; a linked action by what the
          // request says, else by the read itself (what the real hero does without a stamp).
          at: item.ref.kind === 'action' ? (item.action?.at ?? (clock += 1)) : (opts.tileAt ?? 100),
          ...(item.ref.kind === 'device' && canActuate !== false
            ? {
                primary: {
                  // An own choice of `start` leads with an action no call is known for.
                  id:
                    item.ownChoice?.primaryControl === 'start'
                      ? ('start' as const)
                      : primaryIdOf(item.deviceId),
                  label: { key: 'k', params: {}, text: 't' },
                  confirm: null,
                  needsInput: false,
                  local: false,
                },
                secondary: [{ type: 'level' as const, value: 50, step: 10 }],
              }
            : { primaryGated: item.ref.kind === 'device' }),
          ...(item.deviceId === SWITCH && item.ref.kind === 'device'
            ? { state: state.on ? 'on' : 'off', ...opts.switchTile }
            : {}),
          ...(item.deviceId === LOCK
            ? {
                kind: 'lock',
                role: 'lock',
                state: opts.lockState ?? (state.locked ? 'locked' : 'unlocked'),
                guarded: true,
              }
            : {}),
          ...(item.notification === undefined ? {} : { notification: item.notification }),
        }),
      )
    },
    getDetail: async ({ deviceId, canActuate, caller, choiceFrom, ownChoice }) => {
      heroChoiceFrom.push({ method: 'getDetail', deviceId, choiceFrom, ownChoice })
      heroActuate.push(canActuate)
      heroCallers.push(caller)
      if (state.detailThrows.has(deviceId)) throw new Error('the hero read failed')
      const word = (t: string) => ({ key: 'k', params: {}, text: t })
      const rich = deviceId === SWITCH
      const tile = tileOf({ kind: 'device', deviceId }, deviceId, {
        ...(deviceId === LOCK
          ? { kind: 'light', role: 'light', icon: state.locked ? 'lock' : 'lock-open' }
          : {}),
        ...(rich
          ? opts.oscillation === true
            ? { kind: 'fan', role: 'fan' }
            : { kind: 'control', role: 'number' }
          : {}),
        ...(state.deviceName !== null ? { name: state.deviceName } : {}),
        stateText: word(state.locked ? 'Locked' : 'Unlocked'),
        ...(canActuate !== false
          ? {
              primary: {
                id:
                  ownChoice?.primaryControl === 'start'
                    ? 'start'
                    : deviceId === LOCK && state.locked
                      ? 'unlock'
                      : 'turnOn',
                label: word('t'),
                confirm: null,
                needsInput: false,
                local: false,
              },
              secondary: [{ type: 'level' as const, value: state.level, step: 10 }],
            }
          : { primaryGated: true }),
      })
      const rows = rich
        ? [
            {
              id: 'r',
              icon: 'sliders-horizontal' as const,
              label: null,
              status: null,
              pills: [],
              controls: [
                { kind: 'toggle' as const, id: 'sw', label: word('Sw'), on: state.locked },
                {
                  kind: 'slider' as const,
                  id: 'dim',
                  label: word('Dim'),
                  value: state.level,
                  min: 0,
                  max: 100,
                  step: 1,
                  unit: '%',
                },
                {
                  kind: 'picker' as const,
                  id: 'pick',
                  label: word('Pick'),
                  current: state.locked ? 'a' : 'b',
                  options: [
                    { value: 'a', label: word('A') },
                    { value: 'b', label: word('B') },
                  ],
                },
              ],
            },
          ]
        : []
      if (opts.oscillation === true && rich) {
        const [first, ...others] = rows
        const flag = {
          kind: 'toggle' as const,
          id: 'fan.oscillating',
          label: word('Osc'),
          on: true,
        }
        return {
          tile: { ...tile, oscillation: { on: true } },
          facts: [],
          badges: [],
          rows:
            first === undefined
              ? rows
              : [{ ...first, controls: [...first.controls, flag] }, ...others],
          oscillation: [OSCILLATION_AXIS],
        }
      }
      return { tile, facts: [], badges: [], rows }
    },
    getTileChoiceOptions: async ({ deviceId, choiceFrom }) => {
      heroChoiceFrom.push({ method: 'getTileChoiceOptions', deviceId, choiceFrom })
      return {
        ...CHOICE_OPTIONS,
        deviceId,
        stored: infos[choiceFrom ?? deviceId]?.tileChoice ?? null,
        ...opts.choiceOptions,
      }
    },
    resolveControlCall: async ({
      deviceId,
      controlId,
      choiceFrom,
      ownChoice,
    }): Promise<TileCallResolution> => {
      heroChoiceFrom.push({ method: 'resolveControlCall', deviceId, choiceFrom, ownChoice })
      if (controlId === 'plug.keypad') {
        // A plain (unguarded) device exposing a lock control.
        return {
          status: 'ok',
          call: { cap: 'lock-control', method: 'unlock', args: {} },
          confirm: null,
          tile: tileOf({ kind: 'device', deviceId }, deviceId, {
            guarded: false,
          }),
        }
      }
      if (controlId === 'fan.oscillation.horizontal') {
        return {
          status: 'ok',
          call: { cap: 'fan-control', method: 'setOscillationAxis', args: { axis: 'horizontal' } },
          confirm: null,
          tile: tileOf({ kind: 'device', deviceId }, deviceId, { guarded: false }),
        }
      }
      if (controlId !== 'lock.key') return { status: 'refused', reason: 'stale' }
      return {
        status: 'ok',
        call: { cap: 'lock-control', method: 'unlock', args: {} },
        confirm: null,
        tile: tileOf({ kind: 'device', deviceId }, deviceId, {
          guarded: deviceId === LOCK,
        }),
      }
    },
    resolveTileCall: async ({
      deviceId,
      action,
      choiceFrom,
      ownChoice,
    }): Promise<TileCallResolution> => {
      heroChoiceFrom.push({ method: 'resolveTileCall', deviceId, choiceFrom, ownChoice })
      if (opts.callRefusal !== undefined) return { status: 'refused', reason: opts.callRefusal }
      const lock = deviceId === LOCK
      const startLeads = ownChoice?.primaryControl === 'start' && opts.startCall !== undefined
      if (startLeads !== (action === 'start')) return { status: 'refused', reason: 'stale' }
      const mapped = action === 'start' ? opts.startCall : opts.callOf?.[action]
      if (mapped !== undefined) {
        return {
          status: 'ok',
          call: { ...mapped, args: {} },
          confirm: null,
          tile: tileOf({ kind: 'device', deviceId }, deviceId, { guarded: lock }),
        }
      }
      // The real hero offers one primary: any other action is stale.
      if (action !== primaryIdOf(deviceId)) return { status: 'refused', reason: 'stale' }
      return {
        status: 'ok',
        call: lock
          ? {
              cap: 'lock-control',
              method: action === 'unlock' ? 'unlock' : 'lock',
              args: {},
            }
          : { cap: 'switch', method: 'toggle', args: { on: true } },
        confirm: null,
        tile: tileOf({ kind: 'device', deviceId }, deviceId, { guarded: lock }),
      }
    },
  }
  const record = (message: string, ctx?: { tags?: unknown; meta?: unknown }): void => {
    logs.push({ message, tags: ctx?.tags, meta: ctx?.meta })
  }
  const logger: IScopedLogger = {
    debug: (message, ctx) => {
      debugLogs.push({ message, tags: ctx?.tags, meta: ctx?.meta })
    },
    info: record,
    warn: record,
    error: record,
    child: () => logger,
    withTags: () => logger,
  }
  const clusterCalls: string[] = []
  const blockReads: string[] = []
  const listReads: string[] = []
  const memberRef = (id: number) => ({ addonId: 'prov', stableId: `m-${String(id)}` })
  const todayCalls: string[] = []
  const provider = createDeviceTilesProvider({
    health: NO_HEALTH_PORTS,
    widgetLibrary: createWidgetLibrary({ kind: () => null, logger }),
    gridPresets: createGridPresets({ kind: () => null, logger }),
    deviceManager: () => deviceManager,
    actions: () => actions,
    heroLayout: () => hero,
    catalogLookup: () => englishLookup,
    deviceStates: () => ({ getAllSnapshots: async () => ({}) }),
    deviceList: () => ({
      ...deviceList,
      listAll: async (input) => {
        listReads.push('all')
        const rows = (await deviceList.listAll(input)).map((d) => ({
          ...d,
          addonId: opts.addons?.of[d.id],
        }))
        if (opts.group === undefined) return rows
        return [
          ...rows.map((d) => ({ ...d, ...memberRef(d.id) })),
          {
            id: GROUP,
            name: 'All lights',
            isCamera: false,
            disabled: false,
            addonId: 'composer',
            stableId: 'composed-b1',
          },
        ]
      },
    }),
    coreBlocks: () => ({
      get: async ({ blockId }) => {
        blockReads.push(blockId)
        if (opts.group?.read === 'throws') throw new Error('the store is busy')
        if (opts.group?.read === 'missing') return { block: null }
        const members = state.groupMembers.map((id) => ({
          source: memberRef(id),
          cap: 'switch',
          fieldPath: 'on',
        }))
        const [first] = members
        if (first === undefined) throw new Error('a group has a member')
        const helper: HelperSpec =
          opts.group?.helper === 'statistic'
            ? {
                kind: 'statistic',
                stat: 'mean',
                window: { kind: 'calendar', period: 'today' },
                source: first,
              }
            : { kind: 'group', templateId: 'light', aggregate: 'any', members }
        return {
          block: {
            source: {
              kind: 'composition',
              composition: {
                target: { kind: 'new', type: DeviceType.Light },
                features: [],
                helper,
              },
            },
          },
        }
      },
    }),
    addonNames: () => {
      if (opts.addons?.names === null) throw new Error('the registry is not ready')
      return new Map(Object.entries(opts.addons?.names ?? {}))
    },
    todayExtremes: {
      read: async (caller, deviceId, cap, path, current) => {
        todayCalls.push(`${caller.userId}:${String(deviceId)}:${cap}.${path}`)
        return { min: current - 1, max: current + 1, date: '2026-12-26', timeZone: 'Europe/Rome' }
      },
    },
    clusterMetrics: {
      nodeMetric: async (nodeId, metric) => {
        clusterCalls.push(`node:${nodeId ?? 'cluster'}:${metric}`)
        return metric === 'temperature'
          ? { status: 'failed', reason: 'no-value' }
          : { status: 'ok', value: 42, unit: '%', precision: 0 }
      },
      pipelineMetric: async (metric) => {
        clusterCalls.push(`pipeline:${metric}`)
        return { status: 'ok', value: 7, unit: 'fps', precision: 1 }
      },
    },
    deviceProvider: (cap, deviceId) =>
      cap === 'group-status' && (opts.group === undefined || deviceId !== GROUP)
        ? null
        : {
            setOscillationAxis: async (input: unknown) => {
              ran.push({ cap, method: 'setOscillationAxis', input })
              return opts.axisAnswer
            },
            lock: async (input: unknown) => {
              ran.push({ cap, method: 'lock', input })
              if (opts.commandIgnored !== true) state.locked = true
            },
            unlock: async (input: unknown) => {
              ran.push({ cap, method: 'unlock', input })
              if (opts.commandIgnored !== true) state.locked = false
            },
            toggle: async (input: unknown) => {
              if (opts.commandThrows instanceof Error) throw opts.commandThrows
              if (opts.commandThrows === true) throw new Error('offline')
              ran.push({ cap, method: 'toggle', input })
              if (opts.commandIgnored !== true) state.on = true
            },
          },
    subject: async () =>
      opts.subject === null
        ? null
        : {
            username: 'alice',
            ...(opts.subject ?? {
              isAdmin: false,
              scopes: state.scopes ?? [SCOPE],
            }),
          },
    lookup: OWNERSHIP,
    logger,
    ...(opts.watch === undefined ? {} : { watch: opts.watch }),
  })
  return {
    provider,
    ran,
    actionRuns,
    heroItems,
    heroActuate,
    heroCallers,
    heroChoiceFrom,
    tileChoiceWrites,
    logs,
    debugLogs,
    state,
    clusterCalls,
    todayCalls,
    blockReads,
    listReads,
  }
}

const idsOf = (tiles: readonly DeviceTile[]): (number | string)[] =>
  tiles.map((t) => (t.ref.kind === 'device' ? t.ref.deviceId : t.ref.actionId))

describe('getCameraTiles', () => {
  it('lists the linked action, then the shown devices the subject sees, all under the camera', async () => {
    const { provider, heroItems } = world()
    const r = await provider.getCameraTiles({
      deviceId: CAMERA,
      caller: CALLER,
    })
    if (r.unchanged) throw new Error('expected tiles')
    // Hidden, someone else's and a sensor (off by default) are not listed.
    expect(idsOf(r.tiles)).toEqual(['a-light', LOCK, SWITCH])
    expect(r.tiles.every((t) => t.authority === CAMERA)).toBe(true)
    expect(r.tiles.every((t) => t.notification === undefined)).toBe(true)
    expect(heroItems[0]?.map((i) => i.authority)).toEqual([CAMERA, CAMERA, CAMERA])
  })

  it('carries the notification choice, and the off-by-default devices, only with includeHidden', async () => {
    const { provider } = world()
    const r = await provider.getCameraTiles({
      deviceId: CAMERA,
      includeHidden: true,
      caller: CALLER,
    })
    if (r.unchanged) throw new Error('expected tiles')
    expect(idsOf(r.tiles)).toContain(SENSOR)
    expect(
      r.tiles.find((t) => t.ref.kind === 'device' && t.ref.deviceId === SENSOR)?.notification,
    ).toEqual({ shown: false, byDefault: false })
    expect(r.tiles.every((t) => t.notification !== undefined)).toBe(true)
  })

  describe('the change token', () => {
    const read = async (
      provider: ReturnType<typeof world>['provider'],
      over: { ifChangedSince?: string; locale?: 'en' | 'it' } = {},
    ) => provider.getCameraTiles({ deviceId: CAMERA, caller: CALLER, ...over })

    it('answers unchanged only for the token it handed out', async () => {
      const { provider } = world()
      const first = await read(provider)
      if (first.unchanged) throw new Error('expected tiles')
      expect(await read(provider, { ifChangedSince: first.revision })).toEqual({
        unchanged: true,
      })
      expect((await read(provider, { ifChangedSince: 'old' })).unchanged).toBe(false)
    })

    it('a camera with a linked action is unchanged between two reads (a stable stamp)', async () => {
      const { provider } = world()
      const first = await read(provider)
      if (first.unchanged) throw new Error('expected tiles')
      expect(first.tiles.some((t) => t.ref.kind === 'action')).toBe(true)
      expect((await read(provider, { ifChangedSince: first.revision })).unchanged).toBe(true)
    })

    it('an unlinked device changes it', async () => {
      const { provider, state } = world()
      const first = await read(provider)
      if (first.unchanged) throw new Error('expected tiles')
      state.unlinked.add(SWITCH)
      const next = await read(provider, { ifChangedSince: first.revision })
      if (next.unchanged) throw new Error('an unlinked device still reads unchanged')
      expect(idsOf(next.tiles)).not.toContain(SWITCH)
    })

    it('a device whose view was lost changes it', async () => {
      const { provider, state } = world()
      const first = await read(provider)
      if (first.unchanged) throw new Error('expected tiles')
      state.scopes = [
        {
          type: 'grants',
          items: [
            { kind: 'device', deviceId: LOCK },
            { kind: 'device', deviceId: CAMERA },
          ],
        },
      ]
      const next = await read(provider, { ifChangedSince: first.revision })
      if (next.unchanged) throw new Error('a lost view still reads unchanged')
      expect(idsOf(next.tiles)).not.toContain(SWITCH)
    })

    it('a locale switch changes it', async () => {
      const { provider } = world()
      const first = await read(provider, { locale: 'en' })
      if (first.unchanged) throw new Error('expected tiles')
      expect(
        (await read(provider, { ifChangedSince: first.revision, locale: 'it' })).unchanged,
      ).toBe(false)
    })

    it('a renamed linked action changes it', async () => {
      const { provider, state } = world()
      const first = await read(provider)
      if (first.unchanged) throw new Error('expected tiles')
      state.actionName = 'Porch lights'
      state.stamp = 6
      expect((await read(provider, { ifChangedSince: first.revision })).unchanged).toBe(false)
    })

    it('a field that changes nothing else, such as the icon override, changes it', async () => {
      const { provider } = world()
      const first = await read(provider)
      if (first.unchanged) throw new Error('expected tiles')
      const [tile, ...rest] = first.tiles
      if (tile === undefined) throw new Error('expected a tile')
      const recolored = [{ ...tile, iconOverridden: !tile.iconOverridden }, ...rest]
      expect(revisionOf('en', recolored)).not.toBe(revisionOf('en', first.tiles))
    })

    it('getTiles carries the same kind of token, and a lost view is a change', async () => {
      const { provider, state } = world()
      const first = await provider.getTiles({
        deviceIds: [LOCK, SWITCH],
        caller: CALLER,
      })
      if (first.unchanged) throw new Error('expected tiles')
      expect(
        await provider.getTiles({
          deviceIds: [LOCK, SWITCH],
          ifChangedSince: first.revision,
          caller: CALLER,
        }),
      ).toEqual({ unchanged: true })
      state.scopes = [{ type: 'grants', items: [{ kind: 'device', deviceId: LOCK }] }]
      const next = await provider.getTiles({
        deviceIds: [LOCK, SWITCH],
        ifChangedSince: first.revision,
        caller: CALLER,
      })
      expect(next.unchanged).toBe(false)
    })
  })

  describe('what the caller may run is not drawn', () => {
    it('a view-only person is given tiles with a gated primary and no secondary', async () => {
      const { provider, heroActuate } = world({
        subject: { isAdmin: false, scopes: [...VIEW_ONLY] },
      })
      const r = await provider.getCameraTiles({
        deviceId: CAMERA,
        caller: CALLER,
      })
      if (r.unchanged) throw new Error('expected tiles')
      const lock = r.tiles.find((t) => t.ref.kind === 'device' && t.ref.deviceId === LOCK)
      expect(lock?.primary).toBeNull()
      expect(lock?.primaryGated).toBe(true)
      expect(lock?.secondary).toEqual([])
      expect(heroActuate).toContain(false)
    })

    it('a person who may run is given the controls', async () => {
      const { provider } = world()
      const r = await provider.getCameraTiles({
        deviceId: CAMERA,
        caller: CALLER,
      })
      if (r.unchanged) throw new Error('expected tiles')
      const lock = r.tiles.find((t) => t.ref.kind === 'device' && t.ref.deviceId === LOCK)
      expect(lock?.primary?.id).toBe('unlock')
      expect(lock?.secondary.length).toBe(1)
    })

    it('getTiles gates the same way', async () => {
      const { provider } = world({
        subject: { isAdmin: false, scopes: [...VIEW_ONLY] },
      })
      const r = await provider.getTiles({ deviceIds: [LOCK], caller: CALLER })
      if (r.unchanged) throw new Error('expected tiles')
      expect(r.tiles[0]?.primary).toBeNull()
    })
  })

  it('an unknown state has no primary, and a caller who may run neither action of its pair gets the view-only tile (planning#1465)', async () => {
    const act = (id: 'turnOn' | 'turnOff') => ({
      id,
      label: TEXT(id),
      confirm: null,
      needsInput: false,
      local: false,
    })
    const { provider, heroActuate } = world({
      subject: { isAdmin: false, scopes: [...VIEW_ONLY] },
      switchTile: { state: 'unknown', primary: null, pair: [act('turnOn'), act('turnOff')] },
      callOf: {
        turnOn: { cap: 'switch', method: 'toggle' },
        turnOff: { cap: 'switch', method: 'toggle' },
      },
    })
    const r = await provider.getTiles({ deviceIds: [SWITCH], caller: CALLER })
    if (r.unchanged) throw new Error('expected tiles')
    // The caller may not run either: the whole tile is re-read gated, not drawn with live buttons.
    expect(heroActuate).toContain(false)
    expect(r.tiles[0]?.primaryGated).toBe(true)
  })

  it('a caller denied the first action of a pair but allowed the second still gets the second, as the primary (planning#1422)', async () => {
    const act = (id: 'turnOn' | 'turnOff') => ({
      id,
      label: TEXT(id),
      confirm: null,
      needsInput: false,
      local: false,
      opposite: id === 'turnOn' ? ('turnOff' as const) : ('turnOn' as const),
    })
    const { provider } = world({
      subject: {
        isAdmin: false,
        scopes: [
          ...VIEW_ONLY,
          { type: 'capability', target: 'lock-control', access: ['view', 'create'] },
        ],
      },
      switchTile: { state: 'unknown', primary: null, pair: [act('turnOn'), act('turnOff')] },
      callOf: {
        turnOn: { cap: 'switch', method: 'toggle' },
        turnOff: { cap: 'lock-control', method: 'lock' },
      },
    })
    const r = await provider.getTiles({ deviceIds: [SWITCH], caller: CALLER })
    if (r.unchanged) throw new Error('expected tiles')
    const tile = r.tiles[0]
    expect(tile?.pair).toBeUndefined()
    expect(tile?.primary?.id).toBe('turnOff')
    expect(tile?.primary?.opposite).toBeUndefined()
    // The state is still unknown: the lone action never claims a side.
    expect(tile?.state).toBe('unknown')
    expect(tile?.primaryToggle).toBeUndefined()
  })

  it('a row unit with a part the caller may not run is dropped whole, the others are drawn (planning#1422)', async () => {
    const text = TEXT('x')
    const action = (id: 'turnOn' | 'setLevel') => ({
      type: 'action' as const,
      command: { via: 'run' as const, action: id },
      label: text,
      icon: 'power' as const,
      confirm: null,
      needsInput: false,
    })
    const { provider } = world({
      subject: {
        isAdmin: false,
        scopes: [
          ...VIEW_ONLY,
          { type: 'capability', target: 'lock-control', access: ['view', 'create'] },
        ],
      },
      switchTile: {
        rowActions: [
          { id: 'turnOn', parts: [action('turnOn')] },
          { id: 'setLevel', parts: [action('setLevel')] },
        ],
      },
      callOf: {
        turnOn: { cap: 'lock-control', method: 'lock' },
        setLevel: { cap: 'switch', method: 'toggle' },
      },
    })
    const r = await provider.getTiles({ deviceIds: [SWITCH], caller: CALLER })
    if (r.unchanged) throw new Error('expected tiles')
    expect(r.tiles[0]?.rowActions?.map((u) => u.id)).toEqual(['turnOn'])
  })

  it('a subject that is not an enabled user is refused, never an empty list', async () => {
    const { provider } = world({ subject: null })
    await expect(provider.getCameraTiles({ deviceId: CAMERA, caller: CALLER })).rejects.toThrow(
      'device tiles are unavailable',
    )
  })
})

describe('getDetail', () => {
  it('answers the detail of a visible device, with a change token', async () => {
    const { provider } = world()
    const r = await provider.getDetail({ deviceId: LOCK, caller: CALLER })
    if (r.unchanged) throw new Error('expected a detail')
    expect(r.detail?.tile.authority).toBe(LOCK)
    expect(r.detail?.tile.primary?.id).toBe('unlock')
    expect(
      await provider.getDetail({
        deviceId: LOCK,
        ifChangedSince: r.revision,
        caller: CALLER,
      }),
    ).toEqual({
      unchanged: true,
    })
  })

  it('hands the hero the caller of the request, on the gated re-read too', async () => {
    const { provider, heroCallers } = world({ subject: { isAdmin: false, scopes: [...VIEW_ONLY] } })
    await provider.getDetail({ deviceId: LOCK, caller: CALLER })
    await provider.getDeviceDesigns({ deviceIds: [LOCK], caller: CALLER })
    expect(heroCallers.length).toBeGreaterThanOrEqual(4)
    expect(heroCallers.every((c) => c === CALLER)).toBe(true)
  })

  it('a device the caller may not see reads as unknown, and the hero is not asked', async () => {
    const { provider, heroActuate } = world()
    const r = await provider.getDetail({
      deviceId: OWNED_BY_OTHER,
      caller: CALLER,
    })
    if (r.unchanged) throw new Error('expected an answer')
    expect(r.detail).toBeNull()
    expect(heroActuate).toEqual([])
  })

  it('a view-only person is given the gated detail', async () => {
    const { provider, heroActuate } = world({
      subject: { isAdmin: false, scopes: [...VIEW_ONLY] },
    })
    const r = await provider.getDetail({ deviceId: LOCK, caller: CALLER })
    if (r.unchanged) throw new Error('expected a detail')
    expect(r.detail?.tile.primary).toBeNull()
    expect(r.detail?.tile.primaryGated).toBe(true)
    expect(heroActuate).toContain(false)
  })
})

describe('getDetail of a group', () => {
  const ADMIN = { isAdmin: true, scopes: [] }
  const SESSION: CapCaller = { ...CALLER, features: [] }
  const ADMIN_SESSION: CapCaller = { ...CALLER, isAdmin: true, interactive: true }
  const detailOf = async (
    w: ReturnType<typeof world>,
    deviceId = GROUP,
    caller: CapCaller = SESSION,
  ) => {
    const r = await w.provider.getDetail({ deviceId, caller })
    if (r.unchanged || r.detail === null) throw new Error('expected a detail')
    return { detail: r.detail, revision: r.revision, answer: r }
  }

  it('answers an administrator every member, in the order of the group', async () => {
    const w = world({ subject: ADMIN, group: { members: [SWITCH, 98, LOCK] } })
    const { detail, answer } = await detailOf(w, GROUP, ADMIN_SESSION)
    expect(detail.memberIds).toEqual([SWITCH, 98, LOCK])
    const sent = deviceTilesCapability.methods.getDetail.output.parse(answer)
    expect(sent.unchanged ? null : sent.detail?.memberIds).toEqual([SWITCH, 98, LOCK])
  })

  it('answers a person the members they may see, and nothing about the others', async () => {
    const w = world({ group: { members: [98, SWITCH, OWNED_BY_OTHER, LOCK] } })
    expect((await detailOf(w)).detail.memberIds).toEqual([SWITCH, LOCK])
  })

  it('has no field when the person sees no member', async () => {
    const w = world({ group: { members: [98, OWNED_BY_OTHER] } })
    expect((await detailOf(w)).detail).not.toHaveProperty('memberIds')
  })

  it('leaves out disabled and operator-hidden members, for an administrator too', async () => {
    const w = world({ subject: ADMIN, group: { members: [SWITCH, 99, HIDDEN, LOCK] } })
    expect((await detailOf(w, GROUP, ADMIN_SESSION)).detail.memberIds).toEqual([SWITCH, LOCK])
  })

  it('leaves out a member whose device is not listed', async () => {
    const w = world({ subject: ADMIN, group: { members: [GONE, SWITCH] } })
    expect((await detailOf(w, GROUP, ADMIN_SESSION)).detail.memberIds).toEqual([SWITCH])
  })

  it('reads nothing more for a device that is not a group', async () => {
    const w = world({ group: { members: [SWITCH] } })
    expect((await detailOf(w, LOCK)).detail).not.toHaveProperty('memberIds')
    expect(w.blockReads).toEqual([])
    expect(w.listReads).toEqual([])
  })

  it('has no field for a composition that reports like a group and is not one', async () => {
    const w = world({ group: { members: [SWITCH], helper: 'statistic' } })
    expect((await detailOf(w)).detail).not.toHaveProperty('memberIds')
    expect(w.logs).toEqual([])
  })

  it.each([
    'throws',
    'missing',
  ] as const)('has no field and logs once when the block read %s', async (read) => {
    const w = world({ subject: ADMIN, group: { members: [SWITCH], read } })
    expect((await detailOf(w)).detail).not.toHaveProperty('memberIds')
    expect(w.logs.map((l) => l.tags)).toEqual([{ deviceId: GROUP }])
  })

  it('does not ask for the members of a group the caller may not see', async () => {
    const w = world({ subject: { isAdmin: false, scopes: [] }, group: { members: [SWITCH] } })
    const r = await w.provider.getDetail({ deviceId: GROUP, caller: SESSION })
    expect(r.unchanged ? null : r.detail).toBeNull()
    expect(w.blockReads).toEqual([])
  })

  it('a change of members, or of what the caller may see, is not answered as unchanged', async () => {
    const w = world({ group: { members: [SWITCH] } })
    const again = (ifChangedSince: string) =>
      w.provider.getDetail({ deviceId: GROUP, ifChangedSince, caller: SESSION })
    const first = (await detailOf(w)).revision
    expect(await again(first)).toEqual({ unchanged: true })
    w.state.groupMembers = [SWITCH, LOCK]
    const second = await again(first)
    if (second.unchanged) throw new Error('expected the new members')
    expect(second.detail?.memberIds).toEqual([SWITCH, LOCK])
    w.state.scopes = [{ type: 'grants', items: [GROUP, LOCK].map(grant) }]
    const third = await again(second.revision)
    if (third.unchanged) throw new Error('expected the narrowed members')
    expect(third.detail?.memberIds).toEqual([LOCK])
  })

  describe('who is told, through the router', () => {
    beforeEach(async () => {
      await installPolicy()
    })
    afterEach(removePolicy)

    const scopes: UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }] }]
    const signedIn = (isAdmin: boolean): AuthenticatedAgent =>
      makeUser(isAdmin ? 'admin' : 'user', {
        id: CALLER.userId,
        interactive: true,
        ...(isAdmin ? {} : { scopes }),
      })
    const token = (over: {
      readonly isAdmin?: boolean
      readonly deviceBinding?: number
    }): AuthenticatedAgent =>
      agentFromPrincipal({
        subjectId: CALLER.userId,
        username: 'token:t',
        scopes: over.isAdmin === true ? ['*'] : scopes,
        isAdmin: false,
        credentialId: 'c',
        auditTag: 'token',
        interactive: false,
        userDelegated: false,
        ...over,
      })
    const ask = async (user: AuthenticatedAgent, subjectIsAdmin: boolean) => {
      const w = world({
        subject: { isAdmin: subjectIsAdmin, scopes: subjectIsAdmin ? [] : [SCOPE] },
        group: { members: [SWITCH, OWNED_BY_OTHER] },
      })
      const router = buildMountedCapRouterForTest('device-tiles', () => w.provider)
      const answer = await invokeProcedure(
        router,
        'getDetail',
        { ...makeCtx('anonymous'), user },
        { deviceId: GROUP },
      )
      if (!answer.ok) throw new Error(`refused: ${answer.code}`)
      const parsed = deviceTilesCapability.methods.getDetail.output.parse(answer.value)
      if (parsed.unchanged || parsed.detail === null) throw new Error('expected a detail')
      return { memberIds: parsed.detail.memberIds, blockReads: w.blockReads }
    }

    it.each([
      ['an administrator who signed in', signedIn(true), true],
      ['a person who signed in', signedIn(false), false],
      ["an administrator's phone", token({ deviceBinding: 7 }), true],
      ["a person's phone", token({ deviceBinding: 7 }), false],
    ] as const)('names the members to %s', async (_who, user, subjectIsAdmin) => {
      expect((await ask(user, subjectIsAdmin)).memberIds).toContain(SWITCH)
    })

    it.each([
      ["an administrator's narrowed token", token({}), true],
      ["an administrator's full token", token({ isAdmin: true }), true],
      ["a person's narrowed token", token({}), false],
    ] as const)('has no field for %s, and reads no block', async (_who, user, subjectIsAdmin) => {
      const answer = await ask(user, subjectIsAdmin)
      expect(answer.memberIds).toBeUndefined()
      expect(answer.blockReads).toEqual([])
    })
  })
})

describe('getDeviceDesigns', () => {
  it('answers a design per visible device, the rest unavailable, with a version that holds still', async () => {
    const { provider } = world()
    const r = await provider.getDeviceDesigns({
      deviceIds: [LOCK, OWNED_BY_OTHER, 12345],
      caller: CALLER,
    })
    expect(r.unavailable).toEqual([12345, OWNED_BY_OTHER].sort((a, b) => a - b))
    expect(r.failed).toEqual([])
    const [entry] = r.designs
    if (entry === undefined || entry.unchanged) throw new Error('expected a design')
    expect(entry.deviceId).toBe(LOCK)
    expect(Object.keys(entry.design.sizes).sort()).toEqual(['l', 'm', 'row', 's'])
    // The primary flips with the state, so it is bound to the tile, not baked into a command.
    expect(entry.commands.primary).toBeUndefined()
    // How a lit device is filled is declared once, in the design entry, bound to the tile's own reads.
    expect(entry.look).toMatchObject({
      litBind: 'tile.lit',
      toneBind: 'tile.tone',
      cell: 'neutral',
    })
    const again = await provider.getDeviceDesigns({
      deviceIds: [LOCK],
      known: { [String(LOCK)]: entry.designVersion },
      caller: CALLER,
    })
    expect(again.designs).toEqual([
      { unchanged: true, deviceId: LOCK, designVersion: entry.designVersion },
    ])
  })

  it('the version holds still when only the state moves, and changes with the name', async () => {
    const { provider, state } = world()
    const ask = () => provider.getDeviceDesigns({ deviceIds: [LOCK, SWITCH], caller: CALLER })
    const first = await ask()
    // The lock state, the primary, the icon, the toggle, the picker and the slider value all move.
    state.locked = false
    state.level = 90
    const moved = await ask()
    expect(moved).toEqual(first)
    expect(first.designs).toHaveLength(2)
    state.deviceName = 'Renamed'
    const renamed = await ask()
    const versions = (r: typeof first): string[] => r.designs.map((d) => d.designVersion)
    for (const [i, version] of versions(renamed).entries())
      expect(version).not.toBe(versions(first)[i])
  })

  it('a view-only person is given a design with no actions and no controls', async () => {
    const { provider } = world({ subject: { isAdmin: false, scopes: [...VIEW_ONLY] } })
    const r = await provider.getDeviceDesigns({ deviceIds: [SWITCH, LOCK], caller: CALLER })
    expect(r.designs).toHaveLength(2)
    for (const entry of r.designs) {
      if (entry.unchanged) throw new Error('expected a design')
      expect(entry.commands).toEqual({})
      expect(entry.controls).toEqual({})
    }
    const full = world()
    const actor = await full.provider.getDeviceDesigns({ deviceIds: [SWITCH], caller: CALLER })
    const [rich] = actor.designs
    if (rich === undefined || rich.unchanged) throw new Error('expected a design')
    expect(Object.keys(rich.controls).sort()).toEqual(['row.dim', 'row.pick', 'row.sw'])
  })

  it('a device whose read failed is failed, not unavailable', async () => {
    const { provider, state } = world()
    state.detailThrows.add(LOCK)
    const r = await provider.getDeviceDesigns({ deviceIds: [LOCK, SWITCH], caller: CALLER })
    expect(r.failed).toEqual([LOCK])
    expect(r.unavailable).toEqual([])
    expect(r.designs.map((d) => d.deviceId)).toEqual([SWITCH])
  })
})

describe('getTiles', () => {
  it('a device the subject cannot see is null, like an unknown one, in request order', async () => {
    const { provider } = world()
    const r = await provider.getTiles({
      deviceIds: [SWITCH, OWNED_BY_OTHER, 12345, LOCK],
      caller: CALLER,
    })
    if (r.unchanged) throw new Error('expected tiles')
    expect(r.tiles.map((t) => (t === null ? null : t.authority))).toEqual([
      SWITCH,
      null,
      null,
      LOCK,
    ])
  })
})

describe('listSections', () => {
  it('lists only what the subject sees: cameras, devices and rooms with their devices', async () => {
    const { provider } = world()
    const s = await provider.listSections({ caller: CALLER })
    expect(s.cameras).toEqual([CAMERA])
    // Hidden, disabled and someone else's are out.
    expect(s.devices).toEqual([LOCK, SWITCH])
    // One room per area, a device under its OWN area (never its ancestors'); the area's icon.
    // Hidden, disabled, someone else's and an unassigned device are in no room.
    expect(s.locations).toEqual([
      { id: 'a-shed', name: 'Shed', icon: 'map-pin', deviceIds: [SWITCH] },
      {
        id: 'a-yard',
        name: 'Yard',
        icon: 'tree-pine',
        deviceIds: [CAMERA, LOCK],
      },
    ])
  })
})

// The Watch and the phone read their cameras here with a device credential, not a session
// (planning#1544). The provider judges by the person's live row, so both callers read the same.
describe('a device credential of a plain person (planning#1544)', () => {
  const EVERY_DEVICE: Opts = {
    subject: { isAdmin: false, scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }] },
  }

  it("listSections answers the person's cameras, the same as for their own session", async () => {
    const { provider } = world(EVERY_DEVICE)
    const phone = await provider.listSections({ caller: PHONE })
    expect(phone.cameras).toEqual([CAMERA])
    expect(phone.devices).toContain(LOCK)
    expect(phone.devices).not.toContain(OWNED_BY_OTHER)
    expect(phone).toEqual(await provider.listSections({ caller: CALLER }))
  })

  it("getTiles answers a real tile per device, and null for another person's device", async () => {
    const { provider } = world(EVERY_DEVICE)
    const r = await provider.getTiles({
      deviceIds: [CAMERA, LOCK, OWNED_BY_OTHER],
      caller: PHONE,
    })
    if (r.unchanged) throw new Error('expected tiles')
    expect(r.tiles.map((t) => t?.authority ?? null)).toEqual([CAMERA, LOCK, null])
  })

  // Real parts end to end: the mint, the token row, the verifier, the tRPC gates, this provider.
  // Disarm: drop the `adminGate` skip in `capability-scope-reach.ts` and the reads are FORBIDDEN;
  // mount `getTileChoice` / `setTileChoice` `protected` and the refusals are answered.
  describe.each(['phone', 'watch'] as const)('minted, verified and called: %s', (surface) => {
    const PERSON = { isAdmin: false, scopes: [...(EVERY_DEVICE.subject?.scopes ?? [])] }
    const ADMIN = { isAdmin: true, scopes: [] }
    // The transport's stamp of the one addon that may mint.
    const STAMP = { callerAddonId: 'provider-personal-devices' }

    beforeEach(async () => {
      await installPolicy()
    })
    afterEach(removePolicy)

    async function callAs(owner: typeof PERSON | typeof ADMIN) {
      const { provider: mint, verifier } = await credentialWorld({ [CALLER.userId]: owner })
      const out = await mint.mintDeviceToken({
        ...STAMP,
        deviceId: 7,
        ownerUserId: CALLER.userId,
        surface,
      })
      if (out.status !== 'ok') throw new Error('expected a token')
      const principal = await verifier.verify(out.token)
      if (principal === null) throw new Error('expected a principal')
      const tiles = world({ subject: owner })
      const router = buildMountedCapRouterForTest('device-tiles', () => tiles.provider)
      const base = makeCtx('anonymous')
      const as = (user: AuthenticatedAgent) => (method: string, input: unknown) =>
        invokeProcedure(router, method, { ...base, user, deviceScopeLookup: OWNERSHIP }, input)
      return { call: as(agentFromPrincipal(principal)), as, writes: tiles.tileChoiceWrites }
    }

    it("reads the person's cameras and tiles, and not another person's device", async () => {
      const { call } = await callAs(PERSON)
      const sections = await call('listSections', {})
      expect(sections).toMatchObject({ ok: true, value: { cameras: [CAMERA] } })
      const read = await call('getTiles', { deviceIds: [CAMERA, LOCK], locale: 'en' })
      expect(read).toMatchObject({
        ok: true,
        value: { tiles: [{ authority: CAMERA }, { authority: LOCK }] },
      })
      expect(await call('getTiles', { deviceIds: [OWNED_BY_OTHER], locale: 'en' })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    })

    it('offers the person the candidates of their own choice, and never of a device not theirs', async () => {
      const { call } = await callAs(PERSON)
      expect(await call('getOwnTileChoiceOptions', { deviceId: LOCK })).toMatchObject({
        ok: true,
        value: { deviceId: LOCK, controls: [{ id: 'turnOn' }, {}, {}, {}] },
      })
      expect(await call('getOwnTileChoiceOptions', { deviceId: OWNED_BY_OTHER })).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    })

    it('a choice kept for a device the person lost never refuses the read', async () => {
      const { call } = await callAs(PERSON)
      const choices = [{ deviceId: OWNED_BY_OTHER, choice: { primaryControl: 'turnOn' } }]
      const input = { deviceIds: [LOCK], locale: 'en' }
      expect(await call('getTiles', { ...input, choices })).toEqual(await call('getTiles', input))
      expect(await call('getDeviceDesigns', { ...input, choices })).toEqual(
        await call('getDeviceDesigns', input),
      )
    })

    it('a device listed twice in choices, or more choices than devices, is a bad request', async () => {
      const { call } = await callAs(PERSON)
      const entry = (deviceId: number) => ({ deviceId, choice: { primaryControl: 'turnOn' } })
      const many = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1))
      for (const [method, choices] of [
        ['getTiles', [entry(LOCK), entry(LOCK)]],
        ['getTiles', many(65)],
        ['getDeviceDesigns', [entry(LOCK), entry(LOCK)]],
        ['getDeviceDesigns', many(33)],
      ] as const) {
        expect(await call(method, { deviceIds: [LOCK], choices })).toMatchObject({
          ok: false,
          code: 'BAD_REQUEST',
        })
      }
    })

    it.each([
      ['a person', PERSON],
      ['an administrator', ADMIN],
    ])('refuses the tile choice to the device credential of %s', async (_who, owner) => {
      const { call, as, writes } = await callAs(owner)
      const patch = { deviceId: LOCK, choice: { value: null } }
      for (const [method, input] of [
        ['getTileChoice', { deviceId: LOCK }],
        ['setTileChoice', patch],
      ] as const) {
        expect(await call(method, input)).toMatchObject({ ok: false, code: 'FORBIDDEN' })
      }
      expect(writes).toEqual([])
      // The same call reaches the provider for an administrator's session: the gate refused above.
      expect(await as(makeUser('admin'))('getTileChoice', { deviceId: LOCK })).toMatchObject({
        ok: true,
      })
    })
  })
})

// The method a browser asks for a whole page of automatic widgets (planning#765), through the router.
describe('resolveWidgets through the router', () => {
  const scopes: UserScope[] = [{ type: 'grants', items: [{ kind: 'all-devices' }] }]
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  const switches = {
    items: [
      {
        widgetId: 'w',
        widget: 'auto-list',
        config: { rule: { kind: 'switch', test: 'any' }, sort: 'name', limit: 50, empty: 'say' },
      },
    ],
  }

  it('is refused without a session, and answers a person with the devices they see', async () => {
    const tiles = world({ subject: { isAdmin: false, scopes } })
    const router = buildMountedCapRouterForTest('device-tiles', () => tiles.provider)
    const ask = (user: AuthenticatedAgent | 'anonymous') =>
      user === 'anonymous'
        ? invokeProcedure(router, 'resolveWidgets', makeCtx('anonymous'), switches)
        : invokeProcedure(router, 'resolveWidgets', { ...makeCtx('anonymous'), user }, switches)
    expect(await ask('anonymous')).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    // Somebody signed in who was given nothing is refused at the gate.
    expect(await ask(makeUser('user'))).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    const answer = await ask(makeUser('user', { id: CALLER.userId, scopes }))
    expect(answer).toMatchObject({
      ok: true,
      value: { unchanged: false, widgets: [{ kind: 'list', widgetId: 'w' }] },
    })
    expect(JSON.stringify(answer)).not.toContain(`"deviceId":${OWNED_BY_OTHER}`)
  })

  it.each([
    'getDevice',
    'getRoleDisplayDefaults',
  ] as const)('refuses ten seconds after the question when %s hangs, and answers once it does not', async (hangs) => {
    vi.useFakeTimers()
    try {
      const { provider, state } = world({ subject: { isAdmin: true, scopes: [] } })
      const value = {
        widgetId: 'v',
        widget: 'computed-value' as const,
        config: {
          op: 'max',
          inputs: [{ name: 'a', deviceId: SWITCH, cap: 'switch', path: 'on' }],
        },
      }
      const ask = () => provider.resolveWidgets({ caller: CALLER, items: [value] })
      state.hangs = hangs
      const refused = vi.fn()
      ask().catch(refused)
      await vi.advanceTimersByTimeAsync(9_999)
      expect(refused).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(refused).toHaveBeenCalledOnce()
      state.hangs = null
      const answered = vi.fn()
      void ask().then(answered)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(answered).toHaveBeenCalledWith(expect.objectContaining({ unchanged: false }))
    } finally {
      vi.useRealTimers()
    }
  })
})

// A live-view link acts as the person who made it, on its camera only. Real parts: the token row, the
// verifier, the tRPC gates, the stamped caller, this provider.
// Disarm: drop the share-link line of `ownChoice` and the `start` press runs.
describe('a share link that may control (planning#1543)', () => {
  const start: TileChoice = { primaryControl: 'start' }

  async function linkWorld() {
    const owner = { isAdmin: true, scopes: [] }
    const { tokens, verifier } = await credentialWorld({ [CALLER.userId]: owner })
    const { token } = await tokens.mint({
      subjectId: CALLER.userId,
      createdBy: CALLER.userId,
      label: 'Door',
      scopes: [
        { type: 'share-view', grant: { kind: 'grid-view', deviceIds: [CAMERA], control: true } },
      ],
      expiresAt: null,
    })
    const principal = await verifier.verify(token)
    if (principal === null) throw new Error('expected a principal')
    const tiles = world({ subject: owner, startCall: { cap: 'switch', method: 'toggle' } })
    const router = buildMountedCapRouterForTest('device-tiles', () => tiles.provider)
    const base = makeCtx('anonymous')
    const as = (user: AuthenticatedAgent) => (method: string, input: unknown) =>
      invokeProcedure(router, method, { ...base, user, deviceScopeLookup: OWNERSHIP }, input)
    return { ...tiles, link: as(agentFromPrincipal(principal)), person: as(makeUser('admin')) }
  }
  const press = (action: string) => ({
    deviceId: CAMERA,
    ref: { kind: 'device', deviceId: SWITCH },
    action,
    choice: start,
  })

  it('presses what the link shows; a choice sent with it opens no other action', async () => {
    const w = await linkWorld()
    expect(await w.link('run', press('start'))).toMatchObject({
      ok: true,
      value: { status: 'refused', reason: 'stale' },
    })
    expect(w.ran).toEqual([])
    expect(await w.link('run', press('turnOn'))).toMatchObject({
      ok: true,
      value: { status: 'ok' },
    })
    expect(w.heroChoiceFrom.every((c) => c.ownChoice === undefined)).toBe(true)
    // The same press by the person's own session is the one the choice is for.
    expect(await w.person('run', press('start'))).toMatchObject({
      ok: true,
      value: { status: 'ok' },
    })
  })

  it('the choice is ignored on every method that takes one', async () => {
    const w = await linkWorld()
    const caller: CapCaller = { ...CALLER, shareView: true }
    const choices = [{ deviceId: SWITCH, choice: start }]
    await w.provider.getTiles({ deviceIds: [SWITCH], choices, caller })
    await w.provider.getDeviceDesigns({ deviceIds: [SWITCH], choices, caller })
    await w.provider.getDetail({ deviceId: SWITCH, choice: start, caller })
    await w.provider.runControl({
      deviceId: SWITCH,
      controlId: 'plug.keypad',
      choice: start,
      caller,
    })
    expect(w.heroChoiceFrom.map((c) => c.method)).toEqual(
      expect.arrayContaining(['getDetail', 'resolveControlCall']),
    )
    expect(w.heroChoiceFrom.every((c) => c.ownChoice === undefined)).toBe(true)
    expect(w.heroItems.flat().every((i) => i.ownChoice === undefined)).toBe(true)
  })
})

describe('listSections — containers (planning#1361)', () => {
  it('a container lists once, in place of its children, naming the primary child', async () => {
    const { provider } = world({ containers: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.devices).toEqual([LOCK, SWITCH, AC, EMPTY_BOX])
    expect(s.devices).not.toContain(AC_CLIMATE)
    expect(s.devices).not.toContain(AC_SWITCH)
    const ac = s.containers.find((c) => c.id === AC)
    expect(ac).toEqual({
      id: AC,
      primaryChildId: AC_CLIMATE,
      childIds: [AC_SWITCH, AC_CLIMATE],
    })
  })

  it('names the child the operator chose before the one the rule would pick', async () => {
    const { provider } = world({ containers: true, containerPick: 'ac-xfan' })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.containers.find((c) => c.id === AC)?.primaryChildId).toBe(AC_SWITCH)
  })

  it('a container without visible non-camera children is a plain device, not a container', async () => {
    const { provider } = world({ containers: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.containers.find((c) => c.id === EMPTY_BOX)).toBeUndefined()
    expect(s.devices).toContain(EMPTY_BOX)
  })

  it('a camera child folds like any other child, as the admin table nests it', async () => {
    const { provider } = world({ mixed: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.cameras).toEqual([CAMERA])
    expect(s.devices).not.toContain(MIXED_SWITCH)
    expect(s.containers.find((c) => c.id === MIXED)?.childIds).toEqual([MIXED_CAM, MIXED_SWITCH])
  })

  it("a container without an area sits in its child's room; one with its own keeps it", async () => {
    const { provider } = world({ mixed: true })
    const s = await provider.listSections({ caller: CALLER })
    const room = (id: string) => s.locations.find((l) => l.id === id)?.deviceIds
    expect(room('a-shed')).toContain(NO_AREA)
    expect(room('a-shed')).not.toContain(NO_AREA_CHILD)
    expect(room('a-yard')).toContain(MIXED)
  })

  it("a room's deviceIds hold the container, not its children", async () => {
    const { provider } = world({ containers: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.locations.find((l) => l.id === 'a-shed')?.deviceIds).toEqual([SWITCH, AC])
  })

  it('without containers nothing changes', async () => {
    const { provider } = world()
    expect((await provider.listSections({ caller: CALLER })).containers).toEqual([])
  })

  it('getTiles(container) answers the primary child projection: one row, one action', async () => {
    const { provider, heroItems } = world({ containers: true })
    const r = await provider.getTiles({ deviceIds: [AC], caller: CALLER })
    if (r.unchanged) throw new Error('expected tiles')
    expect(heroItems[0]?.map((i) => i.deviceId)).toEqual([AC_CLIMATE])
    expect(r.tiles).toHaveLength(1)
    expect(r.tiles[0]?.authority).toBe(AC_CLIMATE)
    // The row is the container's: its name, not the child's.
    expect(r.tiles[0]?.name).toBe('Air conditioner')
  })

  it('a child the caller may not see is not folded into a container it cannot see', async () => {
    const { provider } = world({
      containers: true,
      subject: {
        isAdmin: false,
        scopes: [{ type: 'grants', items: [{ kind: 'device', deviceId: AC_SWITCH }] }],
      },
    })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.devices).toEqual([AC_SWITCH])
    expect(s.containers).toEqual([])
  })
})

describe('listSections — a non-container host (planning#1361)', () => {
  it("folds a workload host's port into the host, as the admin Devices table nests it", async () => {
    const { provider } = world({ hosts: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.devices).toContain(HOST)
    expect(s.devices).not.toContain(HOST_PORT)
    // The host is a device of its own (planning#1524): its port is folded, it never draws the host.
    expect(s.containers.find((c) => c.id === HOST)).toEqual({
      id: HOST,
      primaryChildId: null,
      childIds: [HOST_PORT],
    })
  })

  it('getTiles(host) answers the host itself, also with a pick left from when it was a container', async () => {
    const { provider, heroItems } = world({ hosts: true, hostPick: 'host-p2' })
    const r = await provider.getTiles({ deviceIds: [HOST], caller: CALLER })
    if (r.unchanged) throw new Error('expected tiles')
    expect(heroItems[0]?.map((i) => i.deviceId)).toEqual([HOST])
    expect(heroItems[0]?.[0]?.choiceFrom).toBeUndefined()
    expect(r.tiles[0]?.authority).toBe(HOST)
  })

  it('a pick left on a non-container is said once per device, not once per read', async () => {
    const w = world({ hosts: true, hostPick: 'host-p2' })
    await w.provider.getTiles({ deviceIds: [HOST], caller: CALLER })
    await w.provider.getTiles({ deviceIds: [HOST], caller: CALLER })
    await w.provider.listSections({ caller: CALLER })
    const said = w.debugLogs.filter((l) => l.message.includes('primary-child'))
    expect(said).toHaveLength(1)
    expect(said[0]?.tags).toEqual({ deviceId: HOST })
    expect(said[0]?.meta).toMatchObject({ type: 'workload', ignored: ['pick'] })
  })

  it('a non-container with no pick and no preference says nothing', async () => {
    const w = world({ hosts: true })
    await w.provider.getTiles({ deviceIds: [HOST], caller: CALLER })
    await w.provider.listSections({ caller: CALLER })
    expect(w.debugLogs.filter((l) => l.message.includes('primary-child'))).toEqual([])
  })

  it('the tile choice of a host is read from the host, not from a child', async () => {
    const w = world({ hosts: true })
    await w.provider.getTileChoice({ deviceId: HOST, caller: CALLER })
    expect(w.heroChoiceFrom.filter((c) => c.method === 'getTileChoiceOptions')).toEqual([
      { method: 'getTileChoiceOptions', deviceId: HOST, choiceFrom: undefined },
    ])
  })

  it('a role-less child of an NVR is a row of its own, as in the admin table', async () => {
    const { provider } = world({ hosts: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.devices).toContain(NVR_CHILD)
    expect(s.containers.find((c) => c.id === NVR)).toBeUndefined()
  })
})

describe('listSections — a camera with accessories (planning#1361)', () => {
  it('folds its accessory under it, as the admin table does; the camera keeps its own tile', async () => {
    const { provider } = world({ hosts: true })
    const s = await provider.listSections({ caller: CALLER })
    expect(s.cameras).toContain(CAM_HOST)
    expect(s.devices).not.toContain(CAM_LIGHT)
    expect(s.containers.find((c) => c.id === CAM_HOST)).toEqual({
      id: CAM_HOST,
      primaryChildId: null,
      childIds: [CAM_LIGHT],
    })
  })
})

describe('runControl — a detail control', () => {
  const key = { deviceId: LOCK, controlId: 'lock.key' }

  it('runs the control the hero resolved, as the subject, observed', async () => {
    const { provider, ran } = world()
    const r = await provider.runControl({ ...key, caller: CALLER })
    expect(r).toMatchObject({ status: 'ok' })
    expect(ran).toEqual([{ cap: 'lock-control', method: 'unlock', input: { deviceId: LOCK } }])
  })

  it('a control the model does not offer is stale and nothing runs', async () => {
    const { provider, ran } = world()
    expect(
      await provider.runControl({
        deviceId: LOCK,
        controlId: 'ghost',
        caller: CALLER,
      }),
    ).toEqual({
      status: 'refused',
      reason: 'stale',
    })
    expect(ran).toEqual([])
  })

  it('a locked phone is refused a guarded CALL even on an unguarded device', async () => {
    const { provider, ran } = world()
    const input = { deviceId: SWITCH, controlId: 'plug.keypad' }
    expect(await provider.runControl({ ...input, caller: PHONE })).toEqual({
      status: 'refused',
      reason: 'phone-locked',
    })
    expect(ran).toEqual([])
    expect(await provider.runControl({ ...input, unlocked: true, caller: PHONE })).toMatchObject({
      status: 'ok',
    })
  })

  it('the same guards as run: a device the caller cannot see, view-only, a locked phone', async () => {
    const hidden = world()
    expect(
      await hidden.provider.runControl({
        deviceId: OWNED_BY_OTHER,
        controlId: 'lock.key',
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
    const viewOnly = world({
      subject: { isAdmin: false, scopes: [...VIEW_ONLY] },
    })
    expect(await viewOnly.provider.runControl({ ...key, caller: CALLER })).toEqual({
      status: 'refused',
      reason: 'no-access',
    })
    const phone = world()
    expect(await phone.provider.runControl({ ...key, caller: PHONE })).toEqual({
      status: 'refused',
      reason: 'phone-locked',
    })
    expect(
      await phone.provider.runControl({
        ...key,
        unlocked: true,
        caller: PHONE,
      }),
    ).toMatchObject({
      status: 'ok',
    })
    expect([...hidden.ran, ...viewOnly.ran]).toEqual([])
  })
})

describe('a caller who may not run the oscillation (planning#1407)', () => {
  const primaryOnly = {
    isAdmin: false,
    scopes: [
      ...VIEW_ONLY,
      {
        type: 'capability' as const,
        target: 'switch',
        access: ['view' as const, 'create' as const],
      },
    ],
  }
  const hasFlag = (d: { rows: readonly { controls: readonly { id?: string }[] }[] }) =>
    d.rows.some((r) => r.controls.some((c) => c.id === 'fan.oscillating'))

  it('an admin keeps the axes and the flag in the detail', async () => {
    const { provider } = world({ oscillation: true, subject: { isAdmin: true, scopes: [] } })
    const r = await provider.getDetail({ deviceId: SWITCH, caller: CALLER })
    if (r.unchanged || r.detail === null) throw new Error('expected a detail')
    expect(r.detail.oscillation).toHaveLength(1)
    expect(hasFlag(r.detail)).toBe(true)
  })
  it('getDetail drops the axes, the per-axis mirror and the flag', async () => {
    const { provider } = world({ oscillation: true, subject: primaryOnly })
    const r = await provider.getDetail({ deviceId: SWITCH, caller: CALLER })
    if (r.unchanged || r.detail === null) throw new Error('expected a detail')
    expect(r.detail.tile.primary).not.toBeNull()
    expect(r.detail.oscillation).toBeUndefined()
    expect(r.detail.tile.oscillation).toBeUndefined()
    expect(hasFlag(r.detail)).toBe(false)
  })
  it('getDeviceDesigns draws no oscillation control for such a caller, and does for an admin', async () => {
    const denied = world({ oscillation: true, subject: primaryOnly })
    const d = await denied.provider.getDeviceDesigns({ deviceIds: [SWITCH], caller: CALLER })
    const [entry] = d.designs
    if (entry === undefined || entry.unchanged) throw new Error('expected a design')
    expect(JSON.stringify(entry.controls)).not.toContain('oscillation')
    expect(JSON.stringify(entry.design)).not.toContain('oscillation')
    const allowed = world({ oscillation: true, subject: { isAdmin: true, scopes: [] } })
    const a = await allowed.provider.getDeviceDesigns({ deviceIds: [SWITCH], caller: CALLER })
    const [full] = a.designs
    if (full === undefined || full.unchanged) throw new Error('expected a design')
    expect(JSON.stringify(full.controls)).toContain('oscillation')
  })
})

describe('runControl — a provider that refuses by value (planning#1407)', () => {
  const axis = { deviceId: LOCK, controlId: 'fan.oscillation.horizontal' }
  const admin = { isAdmin: true, scopes: [] }

  it('an applied answer is ok', async () => {
    const { provider } = world({ subject: admin, axisAnswer: { status: 'applied' } })
    expect(await provider.runControl({ ...axis, caller: CALLER })).toMatchObject({ status: 'ok' })
  })
  it('out-of-range is invalid-value, with the reason logged on the device', async () => {
    const { provider, logs } = world({
      subject: admin,
      axisAnswer: {
        status: 'refused',
        reason: 'out-of-range',
        field: 'sweepTo',
        detail: 'sweepTo is over the limit',
        applied: ['sweepFrom'],
      },
    })
    expect(await provider.runControl({ ...axis, caller: CALLER })).toEqual({
      status: 'refused',
      reason: 'invalid-value',
    })
    expect(logs.some((l) => l.message.includes('refused by the provider'))).toBe(true)
  })
  it('any other refusal is unavailable', async () => {
    const { provider } = world({
      subject: admin,
      axisAnswer: { status: 'refused', reason: 'source-gone', detail: 'gone', applied: [] },
    })
    expect(await provider.runControl({ ...axis, caller: CALLER })).toEqual({
      status: 'refused',
      reason: 'unavailable',
    })
  })
  it('a provider that answers nothing readable is not treated as refused', async () => {
    const { provider } = world({ subject: admin, axisAnswer: undefined })
    expect(await provider.runControl({ ...axis, caller: CALLER })).toMatchObject({ status: 'ok' })
  })
})

describe('run a device tile', () => {
  const lockRun = {
    deviceId: CAMERA,
    ref: { kind: 'device', deviceId: LOCK },
    action: 'unlock',
  } as const

  it('runs the model call as the subject, observed, and returns the settled tile', async () => {
    const { provider, ran } = world()
    const r = await provider.run({ ...lockRun, caller: CALLER })
    expect(r).toMatchObject({ status: 'ok', pending: false })
    expect(ran).toEqual([{ cap: 'lock-control', method: 'unlock', input: { deviceId: LOCK } }])
  })

  it('a lock still moving is pending', async () => {
    const { provider } = world({ lockState: 'moving' })
    expect(await provider.run({ ...lockRun, caller: CALLER })).toMatchObject({
      status: 'ok',
      pending: true,
    })
  })

  it('a command whose read still shows the old state is pending', async () => {
    const { provider, ran } = world({ commandIgnored: true })
    expect(await provider.run({ ...lockRun, caller: CALLER })).toMatchObject({
      status: 'ok',
      pending: true,
    })
    expect(ran).toHaveLength(1)
  })

  it('a command whose read shows the commanded state is not pending', async () => {
    const { provider } = world()
    expect(await provider.run({ ...lockRun, caller: CALLER })).toMatchObject({
      status: 'ok',
      pending: false,
    })
  })

  it('the ran-a-command line carries the state the tile showed', async () => {
    const { provider, logs } = world({ commandIgnored: true })
    await provider.run({ ...lockRun, caller: CALLER })
    const line = logs.find((l) => l.message === 'device tile ran a device command')
    expect(line).toBeDefined()
    expect(line?.meta).toMatchObject({ state: 'locked', pending: true })
  })

  it('an action already satisfied is an ok no-op with the fresh tile, logged', async () => {
    const { provider, ran, logs } = world({ startOn: true })
    const r = await provider.run({
      deviceId: CAMERA,
      ref: { kind: 'device', deviceId: SWITCH },
      action: 'turnOn',
      caller: CALLER,
    })
    expect(r).toMatchObject({
      status: 'ok',
      pending: false,
      tile: { primary: { id: 'turnOff' } },
    })
    expect(ran).toEqual([])
    expect(
      logs.some(
        (l) =>
          /already satisfied/.test(l.message) &&
          JSON.stringify(l.tags) === JSON.stringify({ deviceId: SWITCH }),
      ),
    ).toBe(true)
  })

  it.each([
    ['a partial cover asked to open', 'open', 'close', 'partial'],
    ['a jammed lock asked to lock', 'lock', 'unlock', 'jammed'],
    ['an offline device asked to turn off', 'turnOff', 'turnOn', 'offline'],
    ['an unknown device asked to turn on', 'turnOn', 'turnOff', 'unknown'],
  ] as const)('%s is stale: the opposite primary alone is not the commanded state', async (_n, action, primary, tileState) => {
    const { provider, ran } = world({
      startOn: action === 'turnOn',
      switchTile: {
        state: tileState,
        primary: {
          id: primary,
          label: { key: 'k', params: {}, text: 't' },
          confirm: null,
          needsInput: false,
          local: false,
        },
      },
    })
    expect(
      await provider.run({
        deviceId: SWITCH,
        ref: { kind: 'device', deviceId: SWITCH },
        action,
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
    expect(ran).toEqual([])
  })

  it('a lock already locked answers lock as an ok no-op', async () => {
    const { provider, ran } = world()
    const r = await provider.run({
      ...lockRun,
      action: 'lock',
      caller: CALLER,
    })
    expect(r).toMatchObject({ status: 'ok', pending: false })
    expect(ran).toEqual([])
  })

  it('an action that conflicts with the tile (not the opposite of its primary) stays stale', async () => {
    const { provider, ran } = world()
    expect(
      await provider.run({
        deviceId: SWITCH,
        ref: { kind: 'device', deviceId: SWITCH },
        action: 'lock',
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
    expect(ran).toEqual([])
  })

  it('a device not linked to the camera is not-linked and nothing runs', async () => {
    const { provider, ran } = world()
    const r = await provider.run({
      deviceId: CAMERA,
      ref: { kind: 'device', deviceId: STRANGER },
      action: 'turnOn',
      caller: CALLER,
    })
    expect(r).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(ran).toEqual([])
  })

  it('a subject who may only view is no-access', async () => {
    const { provider, ran } = world({
      subject: { isAdmin: false, scopes: [...VIEW_ONLY] },
    })
    const r = await provider.run({ ...lockRun, caller: CALLER })
    expect(r).toEqual({ status: 'refused', reason: 'no-access' })
    expect(ran).toEqual([])
  })

  it('a phone credential on a guarded tile needs the phone unlocked', async () => {
    const { provider, ran } = world()
    expect(await provider.run({ ...lockRun, caller: PHONE })).toEqual({
      status: 'refused',
      reason: 'phone-locked',
    })
    expect(ran).toEqual([])
    expect(await provider.run({ ...lockRun, unlocked: true, caller: PHONE })).toMatchObject({
      status: 'ok',
    })
    expect(ran).toHaveLength(1)
  })

  it('a phone credential on an unguarded tile needs no unlock', async () => {
    const { provider } = world()
    const r = await provider.run({
      deviceId: CAMERA,
      ref: { kind: 'device', deviceId: SWITCH },
      action: 'turnOn',
      caller: PHONE,
    })
    expect(r).toMatchObject({ status: 'ok' })
  })

  it.each([
    'stale',
    'invalid-value',
    'unavailable',
  ] as const)('the hero refusing %s reaches the caller and nothing runs', async (reason) => {
    const { provider, ran } = world({ callRefusal: reason })
    expect(await provider.run({ ...lockRun, caller: CALLER })).toEqual({
      status: 'refused',
      reason,
    })
    expect(ran).toEqual([])
  })

  it('a failing command is unavailable, logged with the camera deviceId', async () => {
    const { provider, logs } = world({ commandThrows: true })
    const r = await provider.run({
      deviceId: CAMERA,
      ref: { kind: 'device', deviceId: SWITCH },
      action: 'turnOn',
      caller: CALLER,
    })
    expect(r).toEqual({ status: 'refused', reason: 'unavailable' })
    expect(logs.some((l) => JSON.stringify(l.tags) === JSON.stringify({ deviceId: CAMERA }))).toBe(
      true,
    )
  })

  it.each([
    ['alarm.outside-schedule', 'outside-schedule'],
    ['alarm.changed-meanwhile', 'changed-meanwhile'],
    ['alarm.open-devices', 'open-devices'],
    ['alarm.a-later-one', 'unavailable'],
  ])('a command that failed with %s is refused as %s (planning#1622)', async (code, reason) => {
    const { provider } = world({ commandThrows: userError(code, undefined, 'said for a log') })
    const r = await provider.run({
      deviceId: SWITCH,
      ref: { kind: 'device', deviceId: SWITCH },
      action: 'turnOn',
      caller: CALLER,
    })
    expect(r).toEqual({ status: 'refused', reason })
    expect(TileRunResultSchema.parse(r)).toEqual(r)
  })

  it('runs a device directly when the tile is its own authority', async () => {
    const { provider, ran } = world()
    const r = await provider.run({
      deviceId: SWITCH,
      ref: { kind: 'device', deviceId: SWITCH },
      action: 'turnOn',
      caller: CALLER,
    })
    expect(r).toMatchObject({ status: 'ok' })
    expect(ran).toHaveLength(1)
  })

  it('refuses a device the subject may not see, even directly', async () => {
    const { provider, ran } = world()
    const r = await provider.run({
      deviceId: OWNED_BY_OTHER,
      ref: { kind: 'device', deviceId: OWNED_BY_OTHER },
      action: 'turnOn',
      caller: CALLER,
    })
    expect(r).toEqual({ status: 'refused', reason: 'no-access' })
    expect(ran).toEqual([])
  })
})

describe('run an action tile', () => {
  it('runs a linked action as the caller', async () => {
    const { provider, actionRuns } = world()
    const r = await provider.run({
      deviceId: CAMERA,
      ref: { kind: 'action', actionId: 'a-light' },
      action: 'run',
      caller: CALLER,
    })
    expect(r).toMatchObject({ status: 'ok' })
    expect(actionRuns).toEqual([{ actionId: 'a-light', deviceId: CAMERA }])
  })

  it("another camera's action is not-linked; an action other than run is stale", async () => {
    const { provider, actionRuns } = world()
    expect(
      await provider.run({
        deviceId: CAMERA,
        ref: { kind: 'action', actionId: 'a-gate' },
        action: 'run',
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'not-linked' })
    expect(
      await provider.run({
        deviceId: CAMERA,
        ref: { kind: 'action', actionId: 'a-light' },
        action: 'turnOn',
        caller: CALLER,
      }),
    ).toEqual({ status: 'refused', reason: 'stale' })
    expect(actionRuns).toEqual([])
  })
})

describe('the notification default of a tile', () => {
  const base = { cameraId: CAMERA }
  it('follows the tile table, except a camera function switch which stays off', () => {
    const lock = {
      ...base,
      caps: ['lock-control'],
      info: { features: [], disabled: false, type: 'lock' },
    }
    const sensor = {
      ...base,
      caps: ['battery'],
      info: { features: [], disabled: false, type: 'sensor' },
    }
    const ownSwitch = {
      ...base,
      caps: ['switch'],
      info: {
        features: [],
        disabled: false,
        type: 'switch',
        parentDeviceId: CAMERA,
        role: 'pir',
      },
    }
    expect(tileShownByDefault(lock)).toBe(true)
    expect(tileShownByDefault(sensor)).toBe(false)
    expect(tileShownByDefault(ownSwitch)).toBe(false)
  })
})

describe('listPresets', () => {
  const ADMIN: CapCaller = { userId: 'u-root', isAdmin: true }

  it('serves every preset as a v2 design with its presetId; the cluster ones only to an administrator', async () => {
    const admin = await world({ subject: { isAdmin: true, scopes: [] } }).provider.listPresets({
      caller: ADMIN,
    })
    const user = await world().provider.listPresets({ caller: CALLER })
    for (const design of admin.presets) {
      expect(WidgetDesignSchema.safeParse(design).success).toBe(true)
      expect(design.presetId).toBeDefined()
      expect(widgetDesignBoundsViolation(design)).toBeNull()
    }
    const ids = (r: typeof admin) => r.presets.map((p) => p.presetId)
    expect(ids(admin)).toEqual(expect.arrayContaining(['node-metric', 'pipeline', 'running']))
    expect(ids(user)).toContain('running')
    expect(ids(user)).not.toContain('node-metric')
    expect(ids(user)).not.toContain('pipeline')
  })

  it('names the preset in the caller language, English when the caller states none', async () => {
    const { provider } = world()
    const it = await provider.listPresets({ caller: CALLER, locale: 'it' })
    const explicitEn = await provider.listPresets({ caller: CALLER, locale: 'en' })
    const en = await provider.listPresets({ caller: CALLER })
    expect(it.presets.find((p) => p.presetId === 'device-state')?.name).toBe('Stato dispositivo')
    expect(explicitEn.presets.map((p) => p.name)).toEqual(en.presets.map((p) => p.name))
  })

  it('refuses a caller that is not an enabled user', async () => {
    const { provider } = world({ subject: null })
    await expect(provider.listPresets({ caller: CALLER })).rejects.toThrow()
  })
})

describe('readValues', () => {
  const read = (
    provider: ReturnType<typeof world>['provider'],
    items: ReadValueItem[],
    caller: CapCaller = CALLER,
  ) => provider.readValues({ items, caller })
  const ADMIN: CapCaller = { userId: 'u-root', isAdmin: true }

  it('answers node-metric and pipeline for an administrator, in item order, beside a device item', async () => {
    const { provider, state, clusterCalls } = world({
      subject: { isAdmin: true, scopes: [] },
    })
    state.status[SENSOR] = { battery: { level: 57 } }
    const r = await read(
      provider,
      [
        { source: 'node-metric', nodeId: 'n1', metric: 'cpu' },
        { deviceId: SENSOR, cap: 'battery', path: 'level' },
        { source: 'pipeline', metric: 'fps' },
        { source: 'node-metric', metric: 'temperature' },
      ],
      ADMIN,
    )
    expect(r.items.map((i) => i.value)).toEqual([42, 57, 7, null])
    expect(r.items[0]).toMatchObject({
      display: { unit: '%', precision: 0 },
      quantity: null,
    })
    expect(r.items[0]?.series).toBeUndefined()
    // A failed measurement is null with its reason, never 0.
    expect(r.items[3]).toMatchObject({ value: null, reason: 'no-value' })
    expect(clusterCalls).toEqual(['node:n1:cpu', 'pipeline:fps', 'node:cluster:temperature'])
  })

  it('answers not-visible to a non-administrator and never reads the cluster', async () => {
    const { provider, clusterCalls } = world()
    const r = await read(provider, [
      { source: 'node-metric', metric: 'cpu' },
      { source: 'pipeline', metric: 'queue' },
    ])
    expect(r.items.map((i) => [i.value, i.reason])).toEqual([
      [null, 'not-visible'],
      [null, 'not-visible'],
    ])
    expect(clusterCalls).toEqual([])
  })

  it('a cluster item without a metric, or a device item without a device, is no-binding', async () => {
    const { provider } = world({ subject: { isAdmin: true, scopes: [] } })
    const r = await read(
      provider,
      [{ source: 'pipeline' }, { cap: 'battery', path: 'level' }],
      ADMIN,
    )
    expect(r.items.map((i) => i.reason)).toEqual(['no-binding', 'no-binding'])
  })

  it('answers the base-unit value with the quantity and the device display override', async () => {
    const { provider, state } = world()
    state.status[SENSOR] = {
      battery: { level: 57 },
      'numeric-sensor': { value: 21.5, label: 'Hall' },
    }
    const r = await read(provider, [
      { deviceId: SENSOR, cap: 'battery', path: 'level' },
      { deviceId: SENSOR, cap: 'numeric-sensor', path: 'value' },
      { deviceId: SENSOR, cap: 'numeric-sensor', path: 'label' },
    ])
    expect(r.items).toEqual([
      // No override unit can convert a percentage: the base unit shows.
      {
        value: 57,
        quantity: 'percentage',
        display: { unit: '%', precision: 1 },
      },
      // The operator's °F override wins over the metric default; the value stays in °C.
      {
        value: 21.5,
        quantity: 'temperature',
        display: { unit: '°F', precision: 1 },
      },
      { value: 'Hall', quantity: null, display: null },
    ])
  })

  it('falls back to the role defaults, then to the metric default', async () => {
    const { provider, state } = world()
    state.status[THERMOSTAT] = { 'numeric-sensor': { value: 20 } }
    const item = [{ deviceId: THERMOSTAT, cap: 'numeric-sensor', path: 'value' }]
    expect((await read(provider, item)).items[0]?.display).toEqual({
      unit: '°C',
      precision: null,
    })
    state.roleDefaults['thermostat'] = { unit: '°F', precision: 2 }
    expect((await read(provider, item)).items[0]).toEqual({
      value: 20,
      quantity: 'temperature',
      display: { unit: '°F', precision: 2 },
    })
  })

  it('a device that may not be seen reads as not-visible, same as an unknown one', async () => {
    const { provider, state } = world()
    state.status[OWNED_BY_OTHER] = { switch: { on: true } }
    const r = await read(provider, [
      { deviceId: OWNED_BY_OTHER, cap: 'switch', path: 'on' },
      { deviceId: 9999, cap: 'switch', path: 'on' },
    ])
    expect(r.items.map((i) => [i.value, i.reason])).toEqual([
      [null, 'not-visible'],
      [null, 'not-visible'],
    ])
  })

  it('never answers 0 for what it could not read: each cause has its own reason', async () => {
    const { provider, state } = world()
    state.status[SENSOR] = { battery: { level: { nested: 1 } } }
    const r = await read(provider, [
      { deviceId: SENSOR },
      { deviceId: SENSOR, cap: 'lock-control', path: 'state' },
      { deviceId: SENSOR, cap: 'battery', path: 'level' },
      { deviceId: SENSOR, cap: 'numeric-sensor', path: 'value' },
    ])
    expect(r.items.map((i) => [i.value, i.reason])).toEqual([
      [null, 'no-binding'],
      [null, 'no-binding'],
      [null, 'no-value'],
      [null, 'read-failed'],
    ])
    state.statusThrows = true
    const failed = await read(provider, [{ deviceId: SENSOR, cap: 'battery', path: 'level' }])
    expect(failed.items[0]).toEqual({
      value: null,
      quantity: null,
      display: null,
      reason: 'read-failed',
    })
  })

  it('a non-admin without view on the device is refused', async () => {
    const lonely = world({ subject: { isAdmin: false, scopes: [] } })
    lonely.state.status[SENSOR] = { battery: { level: 5 } }
    expect(
      (await read(lonely.provider, [{ deviceId: SENSOR, cap: 'battery', path: 'level' }])).items[0]
        ?.reason,
    ).toBe('not-visible')
  })

  it('answers only the fields the device wires: a secret or unwired path is no-binding', async () => {
    const { provider, state } = world()
    state.status[SENSOR] = {
      'numeric-sensor': { value: 1, setup: { token: 'hunter2' } },
      'device-export': { setup: { uri: 'secret-pairing-material' } },
    }
    const r = await read(provider, [
      { deviceId: SENSOR, cap: 'numeric-sensor', path: 'setup.token' },
      { deviceId: SENSOR, cap: 'device-export', path: 'setup.uri' },
    ])
    expect(r.items).toEqual([
      { value: null, quantity: null, display: null, reason: 'no-binding' },
      { value: null, quantity: null, display: null, reason: 'no-binding' },
    ])
  })

  it('masks the credentials of a URL it does answer', async () => {
    const { provider, state } = world()
    state.status[SENSOR] = {
      'numeric-sensor': { label: 'rtsp://admin:hunter2@192.0.2.9/live' },
    }
    const r = await read(provider, [{ deviceId: SENSOR, cap: 'numeric-sensor', path: 'label' }])
    expect(r.items[0]?.value).toEqual(expect.any(String))
    expect(JSON.stringify(r.items[0])).not.toContain('hunter2')
  })

  // Disarm: ask the history before the visibility and offered-field checks, and this fails.
  it("today's extremes come only with a number this caller was just answered", async () => {
    const { provider, state, todayCalls } = world()
    state.status[SENSOR] = {
      battery: { level: 57 },
      'numeric-sensor': { value: 21.5, label: 'Hall', setup: { token: 'hunter2', pin: 4 } },
    }
    state.status[OWNED_BY_OTHER] = { switch: { on: true }, battery: { level: 3 } }
    const today = true
    const asked = [
      { deviceId: SENSOR, cap: 'battery', path: 'level', today },
      { deviceId: SENSOR, cap: 'battery', path: 'level' },
      { deviceId: SENSOR, cap: 'numeric-sensor', path: 'label', today },
      { deviceId: SENSOR, cap: 'numeric-sensor', path: 'setup.pin', today },
      { deviceId: OWNED_BY_OTHER, cap: 'battery', path: 'level', today },
      { deviceId: 9999, cap: 'battery', path: 'level', today },
      { source: 'pipeline' as const, metric: 'fps' as const, today },
    ]
    const { items } = await read(provider, asked)
    expect(items[0]?.today).toEqual({
      min: 56,
      max: 58,
      date: '2026-12-26',
      timeZone: 'Europe/Rome',
    })
    expect(items.slice(1).map((i) => 'today' in i)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ])
    // A field outside the grant answers like a device that is not there, byte for byte.
    expect(items[4]).toEqual(items[5])
    expect(items[3]?.reason).toBe('no-binding')
    expect(todayCalls).toEqual([`${CALLER.userId}:${String(SENSOR)}:battery.level`])
  })

  it('a subject that is not an enabled user is refused, never an empty list', async () => {
    const { provider } = world({ subject: null })
    await expect(
      read(provider, [{ deviceId: SENSOR, cap: 'battery', path: 'level' }]),
    ).rejects.toThrow()
  })
})

describe('the widget watch tap (planning#1443)', () => {
  function spyTap() {
    const calls: { kind: 'tiles' | 'values'; caller: CapCaller; ids: readonly number[] }[] = []
    let reader: WidgetReader | null = null
    const tap: WidgetWatchTap = {
      bindReader: (r) => {
        reader = r
      },
      recordTiles: (caller, _locale, ids) => {
        calls.push({ kind: 'tiles', caller, ids })
      },
      recordValues: (caller, items) => {
        calls.push({ kind: 'values', caller, ids: items.flatMap((i) => i.deviceId ?? []) })
      },
    }
    const readerOf = (): WidgetReader => {
      if (reader === null) throw new Error('no reader was bound')
      return reader
    }
    return { calls, tap, readerOf }
  }

  it('reports what a phone read, with its caller, also when the answer is "unchanged"', async () => {
    const { calls, tap } = spyTap()
    const { provider } = world({ watch: tap })
    const first = await provider.getTiles({ deviceIds: [LOCK, SWITCH], caller: PHONE })
    if (first.unchanged) throw new Error('expected tiles')
    await provider.getTiles({
      deviceIds: [LOCK, SWITCH],
      caller: PHONE,
      ifChangedSince: first.revision,
    })
    await provider.readValues({
      items: [{ deviceId: SENSOR, cap: 'battery', path: 'level' }],
      caller: PHONE,
    })
    expect(calls).toEqual([
      { kind: 'tiles', caller: PHONE, ids: [LOCK, SWITCH] },
      { kind: 'tiles', caller: PHONE, ids: [LOCK, SWITCH] },
      { kind: 'values', caller: PHONE, ids: [SENSOR] },
    ])
  })

  it('a re-read through the bound reader is not itself reported, and keeps the visibility rules', async () => {
    const { calls, tap, readerOf } = spyTap()
    const { provider } = world({ watch: tap })
    expect(provider).toBeDefined()
    const tiles = await readerOf().tiles(PHONE, [LOCK, OWNED_BY_OTHER], 'en', new Map())
    // Someone else's device reads as absent for this caller: the same gate as a normal read.
    expect(tiles.map((t) => t?.ref ?? null)).toEqual([{ kind: 'device', deviceId: LOCK }, null])
    await readerOf().values(PHONE, [{ deviceId: SENSOR, cap: 'battery', path: 'level' }])
    expect(calls).toEqual([])
  })

  it('the own choice is reported with the tiles, and a re-read is drawn with it (planning#1543)', async () => {
    const { tap, readerOf } = spyTap()
    const recorded: ReadonlyMap<number, TileChoice>[] = []
    const { provider, heroItems } = world({
      watch: { ...tap, recordTiles: (_c, _l, _i, _t, choices) => void recorded.push(choices) },
    })
    const choice: TileChoice = { primaryValue: 'measurement:power' }
    await provider.getTiles({
      deviceIds: [LOCK],
      choices: [{ deviceId: LOCK, choice }],
      caller: PHONE,
    })
    expect(recorded).toEqual([new Map([[LOCK, choice]])])
    await readerOf().tiles(PHONE, [LOCK], 'en', recorded[0] ?? new Map())
    // Each read also reads the tile without it, to judge what it may open.
    const drawn = heroItems.filter((items) => items[0]?.ownChoice !== undefined)
    expect(drawn.map((items) => items[0]?.ownChoice)).toEqual([choice, choice])
  })

  it('a recording that throws never fails the read, and its warning names the phone', async () => {
    const { provider, logs } = world({
      watch: {
        bindReader: () => undefined,
        recordTiles: () => {
          throw new Error('boom')
        },
        recordValues: () => {
          throw new Error('boom')
        },
      },
    })
    const r = await provider.getTiles({ deviceIds: [LOCK], caller: PHONE })
    expect(r.unchanged).toBe(false)
    expect(
      logs.some(
        (l) =>
          l.message === 'widget watch could not record a read' &&
          JSON.stringify(l.tags) === JSON.stringify({ deviceId: 7 }),
      ),
    ).toBe(true)
  })
})

describe('the operator tile choice', () => {
  const ask = (w: ReturnType<typeof world>, deviceId: number, choice: TileChoicePatch) =>
    w.provider.setTileChoice({ deviceId, choice, caller: CALLER })

  it('stores only the fields written, and answers the options re-read', async () => {
    const w = world()
    const out = await ask(w, SWITCH, { primaryValue: 'measurement:power' })
    expect(w.tileChoiceWrites).toEqual([
      { deviceId: SWITCH, tileChoice: { primaryValue: 'measurement:power' } },
    ])
    expect(out.stored).toEqual({ primaryValue: 'measurement:power' })
    await ask(w, SWITCH, { secondaryControls: ['setLevel', 'setMode'] })
    expect(w.tileChoiceWrites[1]?.tileChoice).toEqual({
      primaryValue: 'measurement:power',
      secondaryControls: ['setLevel', 'setMode'],
    })
  })

  it('resets one field with null and the last one clears the choice', async () => {
    const w = world()
    await ask(w, SWITCH, { primaryValue: 'measurement:power', primaryControl: 'turnOn' })
    await ask(w, SWITCH, { primaryValue: null })
    expect(w.tileChoiceWrites[1]?.tileChoice).toEqual({ primaryControl: 'turnOn' })
    await ask(w, SWITCH, { primaryControl: null })
    expect(w.tileChoiceWrites[2]?.tileChoice).toBeNull()
  })

  it('refuses an unknown key by name, a wrong slot and a duplicate, and writes nothing', async () => {
    const w = world()
    await expect(ask(w, SWITCH, { primaryValue: 'measurement:nope' })).rejects.toThrow(
      "'measurement:nope'",
    )
    // A stepper is a secondary, never the primary.
    await expect(ask(w, SWITCH, { primaryControl: 'setLevel' })).rejects.toThrow("'setLevel'")
    await expect(ask(w, SWITCH, { secondaryControls: ['setLevel', 'setLevel'] })).rejects.toThrow(
      "'setLevel'",
    )
    await expect(
      ask(w, SWITCH, { secondaryControls: ['setLevel', 'setMode', 'setSpeed'] }),
    ).rejects.toThrow('at most 2')
    expect(w.tileChoiceWrites).toEqual([])
  })

  it('refuses a device the caller may not see', async () => {
    const w = world()
    await expect(ask(w, OWNED_BY_OTHER, { primaryValue: 'measurement:power' })).rejects.toThrow(
      'not available',
    )
    expect(await w.provider.getTileChoice({ deviceId: OWNED_BY_OTHER, caller: CALLER })).toBeNull()
  })

  it('the design version changes with the stored choice and holds still otherwise', async () => {
    const w = world()
    const version = async () => {
      const r = await w.provider.getDeviceDesigns({ deviceIds: [SWITCH], caller: CALLER })
      const [entry] = r.designs
      if (entry === undefined) throw new Error('expected a design')
      return entry.designVersion
    }
    const before = await version()
    expect(await version()).toBe(before)
    await ask(w, SWITCH, { primaryValue: 'measurement:power' })
    expect(await version()).not.toBe(before)
  })

  it('a container asks the primary child and keeps its own choice', async () => {
    const w = world({ containers: true })
    const out = await w.provider.getTileChoice({ deviceId: AC, caller: CALLER })
    expect(out?.deviceId).toBe(AC)
    await ask(w, AC, { primaryValue: 'measurement:power' })
    expect(w.tileChoiceWrites[0]?.deviceId).toBe(AC)
  })
})

describe('whose tile choice a read or a run applies', () => {
  const from = (w: ReturnType<typeof world>, method: string) =>
    w.heroChoiceFrom.filter((c) => c.method === method).map((c) => c.choiceFrom)

  it('the tile of a container names the container, and the denied check reads with it', async () => {
    const w = world({
      containers: true,
      subject: {
        isAdmin: false,
        scopes: [
          { type: 'capability', target: 'hero-layout', access: ['view'] },
          { type: 'device', selector: { kind: 'ids', ids: [AC, AC_CLIMATE] }, access: ['view'] },
        ],
      },
    })
    const r = await w.provider.getTiles({ deviceIds: [AC], caller: CALLER })
    if (r.unchanged) throw new Error('expected tiles')
    expect(w.heroItems[0]?.[0]?.choiceFrom).toBe(AC)
    expect(from(w, 'resolveTileCall')).toEqual([AC])
  })

  it('a run, a control run and the detail carry the choiceFrom of the tile they came from', async () => {
    const w = world({ containers: true })
    await w.provider.getDetail({ deviceId: AC_CLIMATE, choiceFrom: AC, caller: CALLER })
    expect(from(w, 'getDetail')).toEqual([AC])
    await w.provider.run({
      deviceId: AC_CLIMATE,
      ref: { kind: 'device', deviceId: AC_CLIMATE },
      action: 'turnOn',
      choiceFrom: AC,
      caller: CALLER,
    })
    expect(from(w, 'resolveTileCall')).toContain(AC)
    expect(from(w, 'resolveTileCall').every((c) => c === AC)).toBe(true)
    await w.provider.runControl({
      deviceId: AC_CLIMATE,
      controlId: 'lock.key',
      choiceFrom: AC,
      caller: CALLER,
    })
    expect(from(w, 'resolveControlCall')).toEqual([AC])
  })

  it('the designs follow the choiceFrom of the tile: the read, and a version that moves with the container choice', async () => {
    const w = world({ containers: true })
    const version = async (choiceFrom?: number): Promise<string> => {
      const r = await w.provider.getDeviceDesigns({
        deviceIds: [AC_CLIMATE],
        ...(choiceFrom === undefined ? {} : { choiceFrom: { [String(AC_CLIMATE)]: choiceFrom } }),
        caller: CALLER,
      })
      const [entry] = r.designs
      if (entry === undefined) throw new Error('expected a design')
      return entry.designVersion
    }
    const own = await version()
    const drawnFromContainer = await version(AC)
    expect(from(w, 'getDetail')).toEqual([undefined, AC])
    // Nothing stored yet: the same design, the same version.
    expect(drawnFromContainer).toBe(own)
    await w.provider.setTileChoice({
      deviceId: AC,
      choice: { primaryValue: 'measurement:power' },
      caller: CALLER,
    })
    expect(await version(AC)).not.toBe(drawnFromContainer)
    expect(await version()).toBe(own)
    // A container the caller cannot see is not honoured.
    expect(await version(OWNED_BY_OTHER)).toBe(own)
  })

  it('the same device asked with no choiceFrom keeps its own, and a container the caller cannot see is not honoured', async () => {
    const w = world({ containers: true })
    await w.provider.getDetail({ deviceId: AC_CLIMATE, caller: CALLER })
    await w.provider.getDetail({
      deviceId: AC_CLIMATE,
      choiceFrom: OWNED_BY_OTHER,
      caller: CALLER,
    })
    expect(from(w, 'getDetail')).toEqual([undefined, undefined])
  })

  it('a device without a stored choice is versioned by the whole entry, how it is filled (look) included, so a client that held the old one asks again', async () => {
    const w = world()
    const r = await w.provider.getDeviceDesigns({ deviceIds: [SWITCH], caller: CALLER })
    const [entry] = r.designs
    if (entry === undefined || entry.unchanged) throw new Error('expected a design')
    const before = createHash('sha1')
      .update(JSON.stringify(['en', entry.design, entry.commands, entry.controls, entry.look]))
      .digest('base64url')
    expect(entry.designVersion).toBe(before)
  })
})

describe("the caller's own tile choice (planning#1543)", () => {
  const A: TileChoice = { primaryValue: 'measurement:power' }
  const B: TileChoice = { secondaryControls: ['setLevel'] }
  const owns = (w: ReturnType<typeof world>, method: string) =>
    w.heroChoiceFrom.filter((c) => c.method === method).map((c) => c.ownChoice)
  const tilesOf = async (
    w: ReturnType<typeof world>,
    deviceId: number,
    choice?: TileChoice,
    ifChangedSince?: string,
  ) =>
    w.provider.getTiles({
      deviceIds: [deviceId],
      ...(choice === undefined ? {} : { choices: [{ deviceId, choice }] }),
      ...(ifChangedSince === undefined ? {} : { ifChangedSince }),
      caller: CALLER,
    })

  it('reaches the hero for the device it names, and no other', async () => {
    const w = world()
    await w.provider.getTiles({
      deviceIds: [LOCK, SWITCH],
      choices: [{ deviceId: SWITCH, choice: A }],
      caller: CALLER,
    })
    expect(w.heroItems[0]?.map((i) => i.ownChoice)).toEqual([undefined, A])
  })

  it('an entry for a device not asked for, or not visible, changes nothing at all', async () => {
    const plain = await tilesOf(world(), SWITCH)
    for (const deviceId of [LOCK, OWNED_BY_OTHER, 4242]) {
      const r = await world().provider.getTiles({
        deviceIds: [SWITCH],
        choices: [{ deviceId, choice: A }],
        caller: CALLER,
      })
      expect(r).toEqual(plain)
    }
    // Asked for and not visible: the same answer as an id that does not exist.
    const answer = async (deviceId: number) => {
      const r = await tilesOf(world(), deviceId, A)
      return r.unchanged ? 'unchanged' : r.tiles
    }
    expect(await answer(OWNED_BY_OTHER)).toEqual([null])
    expect(await answer(4242)).toEqual([null])
  })

  it('no choice, an empty list and an empty choice are the read of today', async () => {
    const plain = await tilesOf(world(), SWITCH)
    expect(await tilesOf(world(), SWITCH, {})).toEqual(plain)
    const none = { deviceIds: [SWITCH], choices: [], caller: CALLER }
    expect(await world().provider.getTiles(none)).toEqual(plain)
    if (plain.unchanged) throw new Error('expected tiles')
    expect(plain.revision).toBe(revisionOf('en', plain.tiles))
  })

  it('one `since`, two choices: the second is never `unchanged` (tiles)', async () => {
    const w = world()
    const first = await tilesOf(w, SWITCH, A)
    if (first.unchanged) throw new Error('expected tiles')
    expect((await tilesOf(w, SWITCH, A, first.revision)).unchanged).toBe(true)
    expect((await tilesOf(w, SWITCH, B, first.revision)).unchanged).toBe(false)
    expect((await tilesOf(w, SWITCH, undefined, first.revision)).unchanged).toBe(false)
  })

  it('one `since`, two choices: the second is never `unchanged` (detail)', async () => {
    const w = world()
    const read = (choice: TileChoice | undefined, ifChangedSince?: string) =>
      w.provider.getDetail({
        deviceId: SWITCH,
        ...(choice === undefined ? {} : { choice }),
        ...(ifChangedSince === undefined ? {} : { ifChangedSince }),
        caller: CALLER,
      })
    const first = await read(A)
    if (first.unchanged) throw new Error('expected a detail')
    expect((await read(A, first.revision)).unchanged).toBe(true)
    expect((await read(B, first.revision)).unchanged).toBe(false)
    expect((await read(undefined, first.revision)).unchanged).toBe(false)
    expect(owns(w, 'getDetail')).toEqual([A, A, B, undefined])
  })

  it('one known version, two choices: the second is never `unchanged` (designs)', async () => {
    const w = world()
    const read = async (choice: TileChoice | undefined, version?: string) => {
      const r = await w.provider.getDeviceDesigns({
        deviceIds: [SWITCH],
        ...(choice === undefined ? {} : { choices: [{ deviceId: SWITCH, choice }] }),
        ...(version === undefined ? {} : { known: { [String(SWITCH)]: version } }),
        caller: CALLER,
      })
      const [entry] = r.designs
      if (entry === undefined) throw new Error('expected a design')
      return entry
    }
    const plain = await read(undefined)
    const first = await read(A)
    expect(first.designVersion).not.toBe(plain.designVersion)
    expect((await read(A, first.designVersion)).unchanged).toBe(true)
    expect((await read(B, first.designVersion)).unchanged).toBe(false)
    expect((await read({}, plain.designVersion)).unchanged).toBe(true)
    // The stored choice still moves it: a field the person left out follows the operator's.
    await w.provider.setTileChoice({
      deviceId: SWITCH,
      choice: { primaryControl: 'turnOn' },
      caller: CALLER,
    })
    expect((await read(A, first.designVersion)).unchanged).toBe(false)
  })

  it('names the container that was asked for, and is applied to the child that stands in for it', async () => {
    const w = world({ containers: true })
    const options = await w.provider.getOwnTileChoiceOptions({ deviceId: AC, caller: CALLER })
    expect(options?.deviceId).toBe(AC)
    const r = await w.provider.getTiles({
      deviceIds: [AC],
      // The child's own entry names a device that was not asked for: ignored.
      choices: [
        { deviceId: AC_CLIMATE, choice: B },
        { deviceId: AC, choice: A },
      ],
      caller: CALLER,
    })
    if (r.unchanged) throw new Error('expected tiles')
    expect(r.tiles[0]?.ref).toEqual({ kind: 'device', deviceId: AC_CLIMATE })
    expect(w.heroItems[0]?.[0]).toMatchObject({
      deviceId: AC_CLIMATE,
      choiceFrom: AC,
      ownChoice: A,
    })
  })

  it('a run and a control run are resolved, and answered, with it', async () => {
    const w = world({ containers: true })
    const scope = { choiceFrom: AC, choice: A, caller: CALLER }
    const ref = { kind: 'device' as const, deviceId: AC_CLIMATE }
    const ran = await w.provider.run({ deviceId: AC_CLIMATE, ref, action: 'turnOn', ...scope })
    expect(ran.status).toBe('ok')
    await w.provider.runControl({ deviceId: AC_CLIMATE, controlId: 'lock.key', ...scope })
    expect(owns(w, 'resolveTileCall')[0]).toEqual(A)
    expect(owns(w, 'resolveControlCall')).toEqual([A])
    // The settled tile of each: the first read after a run carries the choice.
    expect(w.heroItems.filter(([i]) => i?.ownChoice !== undefined)).toHaveLength(2)
  })

  it('never opens a tile that is view-only without it', async () => {
    const start: TileChoice = { primaryControl: 'start' }
    const subject = { isAdmin: false, scopes: [...VIEW_ONLY] }
    // The control it leads with cannot be judged here, which alone would draw it as able.
    const able = await tilesOf(world(), SWITCH, start)
    expect(able.unchanged ? null : able.tiles[0]?.primary?.id).toBe('start')
    const w = world({ subject })
    const r = await tilesOf(w, SWITCH, start)
    if (r.unchanged) throw new Error('expected tiles')
    expect(r.tiles[0]).toMatchObject({ primary: null, primaryGated: true, secondary: [] })
    await w.provider.getDetail({ deviceId: SWITCH, choice: start, caller: CALLER })
    expect(w.heroActuate.at(-1)).toBe(false)
    w.heroActuate.length = 0
    await w.provider.getDeviceDesigns({
      deviceIds: [SWITCH],
      choices: [{ deviceId: SWITCH, choice: start }],
      caller: CALLER,
    })
    expect(w.heroActuate.at(-1)).toBe(false)
  })

  it('a control picked but not allowed is not drawn, and a run of it is refused', async () => {
    const w = world({
      subject: {
        isAdmin: false,
        scopes: [
          ...VIEW_ONLY,
          { type: 'capability', target: 'lock-control', access: ['view', 'create'] },
        ],
      },
      callOf: {
        turnOn: { cap: 'lock-control', method: 'lock' },
        setLevel: { cap: 'switch', method: 'toggle' },
      },
    })
    const r = await tilesOf(w, SWITCH, B)
    if (r.unchanged) throw new Error('expected tiles')
    expect(r.tiles[0]?.primary?.id).toBe('turnOn')
    expect(r.tiles[0]?.secondary).toEqual([])
    const ran = await w.provider.run({
      deviceId: SWITCH,
      ref: { kind: 'device', deviceId: SWITCH },
      action: 'setLevel',
      value: 10,
      choice: B,
      caller: CALLER,
    })
    expect(ran).toEqual({ status: 'refused', reason: 'no-access' })
    expect(w.ran).toEqual([])
  })

  describe('a primary they may not run, on a tile they may', () => {
    const MAY_SWITCH: UserScope[] = [
      ...VIEW_ONLY,
      { type: 'capability', target: 'switch', access: ['view', 'create'] },
    ]
    const own: TileChoice = { primaryControl: 'start', primaryValue: 'measurement:power' }
    const kept: TileChoice = { primaryValue: 'measurement:power' }
    const denied = () =>
      world({
        subject: { isAdmin: false, scopes: MAY_SWITCH },
        startCall: { cap: 'lock-control', method: 'lock' },
      })
    const press = (w: ReturnType<typeof world>, action: 'start' | 'turnOn') =>
      w.provider.run({
        deviceId: SWITCH,
        ref: { kind: 'device', deviceId: SWITCH },
        action,
        choice: own,
        caller: CALLER,
      })

    it('falls back to the primary they would have without it, and keeps the rest of the choice', async () => {
      const w = denied()
      const r = await tilesOf(w, SWITCH, own)
      if (r.unchanged) throw new Error('expected tiles')
      expect(r.tiles[0]).toMatchObject({ primary: { id: 'turnOn' }, primaryGated: false })
      expect(w.heroItems.at(-1)?.[0]?.ownChoice).toEqual(kept)
      expect(w.heroActuate).not.toContain(false)
    })

    it('the same on the detail and on the design', async () => {
      const w = denied()
      const d = await w.provider.getDetail({ deviceId: SWITCH, choice: own, caller: CALLER })
      if (d.unchanged) throw new Error('expected a detail')
      expect(d.detail?.tile.primary?.id).toBe('turnOn')
      const designs = await w.provider.getDeviceDesigns({
        deviceIds: [SWITCH],
        choices: [{ deviceId: SWITCH, choice: own }],
        caller: CALLER,
      })
      expect(designs.designs).toHaveLength(1)
      expect(w.heroActuate).not.toContain(false)
    })

    it('the action drawn in its place runs, the denied one is refused', async () => {
      const w = denied()
      expect(await press(w, 'start')).toEqual({ status: 'refused', reason: 'no-access' })
      expect(w.ran).toEqual([])
      expect((await press(w, 'turnOn')).status).toBe('ok')
      expect(w.ran).toEqual([expect.objectContaining({ cap: 'switch', method: 'toggle' })])
    })

    it('an allowed one leads, and an action its tile does not offer stays stale', async () => {
      const w = world({
        subject: { isAdmin: false, scopes: MAY_SWITCH },
        startCall: { cap: 'switch', method: 'toggle' },
      })
      const r = await tilesOf(w, SWITCH, own)
      expect(r.unchanged ? null : r.tiles[0]?.primary?.id).toBe('start')
      expect(await press(w, 'turnOn')).toEqual({ status: 'refused', reason: 'stale' })
    })
  })

  describe('the options are offered at the level of the caller', () => {
    const CONTROL = (id: string) => CHOICE_OPTIONS.controls.find((c) => c.id === id) ?? null
    const automatic = {
      value: null,
      primaryControl: CONTROL('turnOn'),
      secondaryControls: ['setLevel', 'setMode'],
    }
    const optionsFor = async (
      subject: Opts['subject'],
      over: Partial<HeroTileChoiceOptions> = {},
    ) => {
      const w = world({ subject, choiceOptions: { automatic, ...over } })
      const ask = { deviceId: SWITCH, caller: CALLER }
      return {
        own: await w.provider.getOwnTileChoiceOptions(ask),
        all: await w.provider.getTileChoice(ask),
      }
    }
    const may = (cap: string): Opts['subject'] => ({
      isAdmin: false,
      scopes: [...VIEW_ONLY, { type: 'capability', target: cap, access: ['view', 'create'] }],
    })
    const idsIn = (o: { controls: readonly { id: string }[] } | null) =>
      o?.controls.map((c) => c.id)

    it('a view-only person is offered every value and no control', async () => {
      const { own, all } = await optionsFor({ isAdmin: false, scopes: [...VIEW_ONLY] })
      expect(own?.values).toEqual(CHOICE_OPTIONS.values)
      expect(own?.controls).toEqual([])
      expect(own?.automatic).toEqual({ value: null, primaryControl: null, secondaryControls: [] })
      expect(idsIn(all)).toEqual(['turnOn', 'setLevel', 'setMode', 'setSpeed'])
    })

    it('a person who may run some is offered those', async () => {
      const { own } = await optionsFor(may('switch'))
      expect(idsIn(own)).toEqual(['turnOn', 'setMode'])
      expect(own?.automatic.primaryControl?.id).toBe('turnOn')
      expect(own?.automatic.secondaryControls).toEqual(['setMode'])
    })

    it('none on a tile that is view-only for them, whichever primary it leads with', async () => {
      // The automatic primary is denied: the whole tile is view-only, so its level is never drawn.
      expect(idsIn((await optionsFor(may('lock-control'))).own)).toEqual([])
      const lockLeads = {
        controls: [...CHOICE_OPTIONS.controls, { ...CHOICE_OPTIONS.controls[0]!, id: 'lock' }],
        controlCalls: [
          ...CHOICE_OPTIONS.controlCalls,
          { id: 'lock', calls: [{ cap: 'lock-control', method: 'lock' }] },
        ],
        stored: { primaryControl: 'lock' },
      }
      expect(idsIn((await optionsFor(may('switch'), lockLeads)).own)).toEqual([])
      // A stored key the device lost leads nothing: the automatic one is judged.
      const lost = { ...lockLeads, stale: ['lock'] }
      expect(idsIn((await optionsFor(may('switch'), lost)).own)).toEqual(['turnOn', 'setMode'])
    })

    it('an administrator is offered everything; the commands behind a control never leave the hub', async () => {
      const { own, all } = await optionsFor({ isAdmin: true, scopes: [] })
      expect(own).toEqual(all)
      expect(own?.controls).toEqual(CHOICE_OPTIONS.controls)
      expect(own).not.toHaveProperty('controlCalls')
    })
  })

  it('the options of a device the caller may not see are null, and nothing is ever stored', async () => {
    const w = world()
    const ask = (deviceId: number) =>
      w.provider.getOwnTileChoiceOptions({ deviceId, caller: CALLER })
    expect(await ask(OWNED_BY_OTHER)).toBeNull()
    expect(await ask(SWITCH)).toEqual(
      await w.provider.getTileChoice({ deviceId: SWITCH, caller: CALLER }),
    )
    await tilesOf(w, SWITCH, A)
    expect(w.tileChoiceWrites).toEqual([])
  })
})

describe('listSections — sources and the rooms of folded children (planning#1547)', () => {
  const OF = {
    [CAMERA]: 'provider-b',
    [LOCK]: 'provider-a',
    [SWITCH]: 'provider-b',
    [OWNED_BY_OTHER]: 'provider-c',
    [AC]: 'provider-a',
    [AC_SWITCH]: 'provider-a',
    [AC_CLIMATE]: 'provider-b',
    [EMPTY_BOX]: 'provider-gone',
  }
  const NAMES = { 'provider-a': 'Zeta home', 'provider-b': 'Alpha cams', 'provider-c': 'Hidden' }

  it('every visible device, containers and children included, is in the one add-on that owns it', async () => {
    const w = world({ containers: true, addons: { of: OF, names: NAMES } })
    const s = await w.provider.listSections({ caller: CALLER })
    // By name; an add-on only an invisible device comes from is not named at all.
    expect(s.sources).toEqual([
      { id: 'provider-b', name: 'Alpha cams', deviceIds: [CAMERA, SWITCH, AC_CLIMATE] },
      { id: 'provider-a', name: 'Zeta home', deviceIds: [LOCK, AC, AC_SWITCH] },
    ])
    // A device whose add-on is gone has no name to show: in no source, said once, tagged.
    await w.provider.listSections({ caller: CALLER })
    expect(w.debugLogs.filter((l) => l.message.includes('no named add-on'))).toEqual([
      expect.objectContaining({ tags: { deviceId: EMPTY_BOX } }),
    ])
  })

  it('is absent, never empty, when the names cannot be read; the rest still answers', async () => {
    for (const names of [null, {}]) {
      const w = world({ addons: { of: OF, names } })
      const s = await w.provider.listSections({ caller: CALLER })
      expect('sources' in s).toBe(false)
      expect(s.cameras).toEqual([CAMERA])
      expect(w.logs.some((l) => l.message.includes('sources are absent'))).toBe(true)
    }
  })

  it('an outage is said once, whatever its shape, and a new one again', async () => {
    let names: Record<string, string> | null = null
    const addons = {
      of: OF,
      get names() {
        return names
      },
    }
    const w = world({ addons })
    const said = async () => {
      await w.provider.listSections({ caller: CALLER })
      return w.logs.filter((l) => l.message.includes('sources are absent')).length
    }
    expect(await said()).toBe(1)
    expect(await said()).toBe(1)
    names = {}
    expect(await said()).toBe(1)
    names = NAMES
    expect(await said()).toBe(1)
    names = null
    expect(await said()).toBe(2)
  })

  it('a folded child is under its OWN area, one without an area in none, and `locations` stays', async () => {
    const s = await world({ mixed: true }).provider.listSections({ caller: CALLER })
    const yard = s.locations.find((l) => l.id === 'a-yard')
    expect(s.childLocations).toEqual([
      { id: 'a-shed', name: 'Shed', icon: expect.any(String), deviceIds: [NO_AREA_CHILD] },
      { ...yard, deviceIds: [MIXED_CAM, MIXED_SWITCH] },
    ])
    expect(yard?.deviceIds).not.toContain(MIXED_SWITCH)
  })

  it('no folded child is an empty list, not an absent one', async () => {
    const s = await world().provider.listSections({ caller: CALLER })
    expect(s.childLocations).toEqual([])
  })
})
