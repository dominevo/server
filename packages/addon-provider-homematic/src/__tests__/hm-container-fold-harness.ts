/**
 * Shared harness of the Homematic container-fold specs (planning#1445): a hand-built
 * `DeviceContext` (the one documented widening, as every homematic spec does), a facade
 * stub that records the commands it receives, and one fixture device per actuator kind.
 */
import {
  type ContainerFoldRecord,
  type DeviceContext,
  DeviceType,
  type IDeviceRuntimeState,
} from '@dominevo/types'
import type {
  ConnectionEvent,
  HmCustomEntity,
  HmDataPoint,
  HmDevice,
  Homematic,
  ValueChangedEvent,
  ValueConfirmedEvent,
  ValueUnreadEvent,
} from 'nodehomematic'
import { homematicFacades } from '../homematic-facade-resolver.js'
import type { HmSessionStatus } from '../homematic-integration-manager.js'
import { hmClimateEntity, hmDataPoint, hmDevice, hmSwitchEntity } from './hm-test-fixtures.js'

export const INTEGRATION_ID = 'hm_fold'
export const ADDRESS = 'FOLD0000000001'
/** The actuator's command channel on every fixture device. */
export const ACTUATOR_CHANNEL = `${ADDRESS}:3`
export const KEY_CHANNEL = `${ADDRESS}:1`

export interface LoggedLine {
  readonly message: string
  readonly extras: unknown
}

export interface DeviceHarness {
  readonly ctx: DeviceContext
  readonly providers: Map<string, unknown>
  readonly warnings: LoggedLine[]
  readonly derivedSpecs: Array<{ deviceId: number; config: Record<string, unknown> | undefined }>
  readonly runtime: () => IDeviceRuntimeState
  /** How many times this instance read its children (a reconcile that ran). */
  readonly reads: { children: number }
}

export interface CtxOptions {
  readonly id?: number
  readonly stableId?: string
  readonly type: DeviceType
  readonly config: Record<string, unknown>
  readonly fold?: ContainerFoldRecord
  /** The `ctx.api` the device sees (default: none). */
  readonly api?: Record<string, unknown>
  /** Runs inside `applyDerivedSpec`: the kernel's rebuild (remove this instance, register another). */
  readonly onApplyDerived?: (
    deviceId: number,
    derived: { config?: Record<string, unknown> },
  ) => Promise<void>
}

export function makeDeviceCtx(options: CtxOptions): DeviceHarness {
  const id = options.id ?? 7
  const stableId = options.stableId ?? `hm:${INTEGRATION_ID}:${ADDRESS}`
  let runtimeRef: IDeviceRuntimeState | null = null
  const providers = new Map<string, unknown>()
  const warnings: LoggedLine[] = []
  const derivedSpecs: Array<{ deviceId: number; config: Record<string, unknown> | undefined }> = []
  const reads = { children: 0 }
  const logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string, extras?: unknown) => {
      warnings.push({ message, extras })
    },
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  const ctx = {
    id,
    stableId,
    parentDeviceId: null,
    deviceMeta: {
      id,
      stableId,
      addonId: 'provider-homematic',
      type: options.type,
      name: 'Fold Device',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
      ...(options.fold !== undefined ? { fold: options.fold } : {}),
    },
    persistedConfig: options.config,
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtimeRef = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtimeRef) {
        runtimeRef.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: options.api ?? {},
    devices: {
      getChildren: async () => {
        reads.children += 1
        return []
      },
      loadConfig: async () => options.config,
      applyDerivedSpec: async (deviceId: number, derived: { config?: Record<string, unknown> }) => {
        derivedSpecs.push({ deviceId, config: derived.config })
        await options.onApplyDerived?.(deviceId, derived)
      },
    },
  } as unknown as DeviceContext
  return {
    ctx,
    providers,
    warnings,
    derivedSpecs,
    reads,
    runtime: () => {
      if (runtimeRef === null) throw new Error('runtime state not bound')
      return runtimeRef
    },
  }
}

// ── facade ────────────────────────────────────────────────────────────────

export type FacadeCall = readonly [method: string, address: string, channel: string]

export interface FacadeHandle {
  readonly facade: Homematic
  readonly calls: FacadeCall[]
  readonly emit: (event: ValueChangedEvent) => void
  /** What the library lists from now on, without a word about it. */
  readonly list: (devices: readonly HmDevice[]) => void
  /** The library lists the device and says so. */
  readonly announce: (name: 'deviceAdded' | 'deviceUpdated', device: HmDevice) => void
  /** A value could not be read again; unless `kept`, the library forgets it first and says so after. */
  readonly unread: (channel: string, parameter: string, kept?: boolean) => void
  /** A value told as unread and kept came again, unchanged: that is all the library says of it. */
  readonly confirm: (channel: string, parameter: string) => void
  /** The CCU no longer lists the device. */
  readonly remove: (address: string) => void
  readonly tellConnection: (event: ConnectionEvent) => void
  readonly fail: (error: Error) => void
  /** How many listeners are attached to an event right now. */
  readonly listenerCount: (name: string) => number
}

type Listener = (payload: unknown) => void

/** The state of the CCU session, as the devices read it. */
export function setSessionStatus(status: HmSessionStatus): void {
  homematicFacades.setSession(INTEGRATION_ID, {
    getInfo: () => ({
      id: INTEGRATION_ID,
      name: 'CCU',
      kind: 'homematic',
      status,
      interfaces: [],
      info: {},
      lastCheckedAt: null,
      error: null,
    }),
    getConnection: () => {
      throw new Error('not read here')
    },
    isUnconfirmed: () => false,
  })
}

/** The device after a push: the library stores the value BEFORE it emits `valueChanged`. */
function withPushedValue(device: HmDevice, event: ValueChangedEvent): HmDevice {
  if (event.device !== device.address) return device
  const point = hmDataPoint({ parameter: event.parameter, type: 'BOOL', value: event.value })
  const known = device.channels.some((channel) => channel.address === event.channel)
  if (!known) {
    const maintenance = { address: event.channel, index: 0, type: 'MAINTENANCE', name: null }
    return { ...device, channels: [...device.channels, { ...maintenance, dataPoints: [point] }] }
  }
  return {
    ...device,
    channels: device.channels.map((channel) =>
      channel.address !== event.channel
        ? channel
        : {
            ...channel,
            dataPoints: [
              ...channel.dataPoints.filter((dp) => dp.parameter !== event.parameter),
              {
                ...point,
                id: idOf(channel.dataPoints, event.parameter) ?? point.id,
                type: typeOf(channel.dataPoints, event.parameter) ?? point.type,
              },
            ],
          },
    ),
  }
}

function idOf(points: readonly HmDataPoint[], parameter: string): string | undefined {
  return points.find((dp) => dp.parameter === parameter)?.id
}

function typeOf(points: readonly HmDataPoint[], parameter: string): string | undefined {
  return points.find((dp) => dp.parameter === parameter)?.type
}

export function makeFacade(device: HmDevice, entities: readonly HmCustomEntity[]): FacadeHandle {
  const calls: FacadeCall[] = []
  let current: readonly HmDevice[] = [device]
  const listeners = new Map<string, Set<Listener>>()
  const tell = (name: string, payload: unknown): void => {
    for (const listener of [...(listeners.get(name) ?? [])]) listener(payload)
  }
  const push = (event: ValueChangedEvent): void => {
    const points = current
      .flatMap((known) => known.channels)
      .find((channel) => channel.address === event.channel)?.dataPoints
    current = current.map((known) => withPushedValue(known, event))
    tell('valueChanged', { ...event, dpId: idOf(points ?? [], event.parameter) ?? event.dpId })
  }
  const unreadKept = new Set<string>()
  const pointOf = (channel: string, parameter: string) => {
    const owner = current.find((known) => known.channels.some((c) => c.address === channel))
    const point = owner?.channels
      .find((c) => c.address === channel)
      ?.dataPoints.find((dp) => dp.parameter === parameter)
    if (owner === undefined || point === undefined) throw new Error('no such data point')
    return { owner, point }
  }
  const record =
    (method: string) =>
    async (address: string, channel: string): Promise<void> => {
      calls.push([method, address, channel])
    }
  const stub = {
    devices: () => [...current],
    customEntities: () => [...entities],
    on: (name: string, listener: Listener) => {
      const heard = listeners.get(name) ?? new Set<Listener>()
      listeners.set(name, heard.add(listener))
      return () => heard.delete(listener)
    },
    switchTurnOn: record('switchTurnOn'),
    switchTurnOff: record('switchTurnOff'),
    coverOpen: record('coverOpen'),
    coverClose: record('coverClose'),
    coverStop: record('coverStop'),
    lockLock: record('lockLock'),
    lockUnlock: record('lockUnlock'),
    climateSetTemperature: async (address: string, channel: string): Promise<void> => {
      calls.push(['climateSetTemperature', address, channel])
    },
  }
  return {
    facade: stub as unknown as Homematic,
    calls,
    emit: push,
    list: (devices) => {
      current = devices
    },
    announce: (name, announced) => {
      current = [...current.filter((known) => known.address !== announced.address), announced]
      tell(name, { device: announced.address, snapshot: announced, replaced: true })
    },
    unread: (channel, parameter, kept = false) => {
      const { owner, point } = pointOf(channel, parameter)
      if (kept) unreadKept.add(point.id)
      const event: ValueUnreadEvent = {
        dpId: point.id,
        device: owner.address,
        channel,
        parameter,
        prevValue: point.value,
        kept,
        ts: 2_000,
      }
      const forgotten: ValueChangedEvent = { ...event, value: null }
      if (!kept) current = current.map((known) => withPushedValue(known, forgotten))
      tell('valueUnread', event)
      if (!kept && point.value !== null) tell('valueChanged', forgotten)
    },
    confirm: (channel, parameter) => {
      const { owner, point } = pointOf(channel, parameter)
      if (!unreadKept.delete(point.id)) throw new Error('the value was not told as unread and kept')
      const { id: dpId, value } = point
      const event: ValueConfirmedEvent = {
        dpId,
        device: owner.address,
        channel,
        parameter,
        value,
        ts: 3_000,
      }
      tell('valueConfirmed', event)
    },
    remove: (address) => {
      current = current.filter((known) => known.address !== address)
      tell('deviceRemoved', { device: address })
    },
    tellConnection: (event) => tell('connection', event),
    fail: (error) => tell('error', error),
    listenerCount: (name) => listeners.get(name)?.size ?? 0,
  }
}

export function valueEvent(
  channel: string,
  parameter: string,
  value: ValueChangedEvent['value'],
): ValueChangedEvent {
  return {
    dpId: `${INTEGRATION_ID}:${channel}:VALUES:${parameter}`,
    device: ADDRESS,
    channel,
    parameter,
    value,
    prevValue: null,
    ts: 1_000,
  }
}

// ── one fixture device per actuator kind ────────────────────────────────────

export type FoldKind = 'switch' | 'cover' | 'light' | 'lock' | 'climate'

export interface KindFixture {
  readonly kind: FoldKind
  readonly deviceType: DeviceType
  readonly capName: string
  readonly device: HmDevice
  readonly entities: readonly HmCustomEntity[]
}

function keyChannel() {
  return {
    address: KEY_CHANNEL,
    index: 1,
    type: 'KEY_TRANSCEIVER',
    dataPoints: [hmDataPoint({ parameter: 'PRESS_SHORT', type: 'ACTION' })],
  }
}

function entity(kind: HmCustomEntity['kind'], extra: Record<string, unknown> = {}): HmCustomEntity {
  // The library's custom-entity union is wide; a kind-and-channel record is all the
  // derivation reads. Widened at this one boundary, as `hm-entity-spec.spec.ts` does.
  return { kind, device: ADDRESS, channel: ACTUATOR_CHANNEL, ...extra } as unknown as HmCustomEntity
}

const FIXTURES: Record<FoldKind, KindFixture> = {
  switch: {
    kind: 'switch',
    deviceType: DeviceType.Switch,
    capName: 'switch',
    device: hmDevice({
      address: ADDRESS,
      type: 'HmIP-BSM',
      channels: [
        keyChannel(),
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'SWITCH_VIRTUAL_RECEIVER',
          dataPoints: [hmDataPoint({ parameter: 'STATE', type: 'BOOL', value: true })],
        },
      ],
    }),
    entities: [hmSwitchEntity({ device: ADDRESS, channel: ACTUATOR_CHANNEL })],
  },
  cover: {
    kind: 'cover',
    deviceType: DeviceType.Cover,
    capName: 'cover',
    device: hmDevice({
      address: ADDRESS,
      type: 'HmIP-BROLL',
      channels: [
        keyChannel(),
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'SHUTTER_VIRTUAL_RECEIVER',
          dataPoints: [hmDataPoint({ parameter: 'LEVEL', value: 0.5 })],
        },
      ],
    }),
    entities: [entity('cover')],
  },
  light: {
    kind: 'light',
    deviceType: DeviceType.Light,
    capName: 'switch',
    device: hmDevice({
      address: ADDRESS,
      type: 'HmIP-BDT',
      channels: [
        keyChannel(),
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'DIMMER_VIRTUAL_RECEIVER',
          dataPoints: [
            hmDataPoint({ parameter: 'STATE', type: 'BOOL', value: true }),
            hmDataPoint({ parameter: 'LEVEL', value: 1 }),
          ],
        },
      ],
    }),
    entities: [entity('light')],
  },
  lock: {
    kind: 'lock',
    deviceType: DeviceType.Lock,
    capName: 'lock-control',
    device: hmDevice({
      address: ADDRESS,
      type: 'HmIP-DLD',
      channels: [
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'DOOR_LOCK_STATE_TRANSMITTER',
          dataPoints: [hmDataPoint({ parameter: 'LOCK_STATE', type: 'ENUM', value: 'LOCKED' })],
        },
      ],
    }),
    entities: [entity('lock')],
  },
  climate: {
    kind: 'climate',
    deviceType: DeviceType.Climate,
    capName: 'climate-control',
    device: hmDevice({
      address: ADDRESS,
      type: 'HmIP-eTRV-2',
      channels: [
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'HEATING_CLIMATECONTROL_TRANSCEIVER',
          dataPoints: [hmDataPoint({ parameter: 'SET_POINT_TEMPERATURE', value: 19 })],
        },
      ],
    }),
    entities: [hmClimateEntity({ device: ADDRESS, channel: ACTUATOR_CHANNEL })],
  },
}

export function kindFixture(kind: FoldKind): KindFixture {
  return FIXTURES[kind]
}

export const FOLD_KINDS: readonly FoldKind[] = ['switch', 'cover', 'light', 'lock', 'climate']

/** Two relays and a key channel: the device that must stay a container. */
export function twoSwitchesFixture(): { device: HmDevice; entities: readonly HmCustomEntity[] } {
  const second = `${ADDRESS}:4`
  return {
    device: hmDevice({
      address: ADDRESS,
      type: 'HmIP-BS2',
      channels: [
        keyChannel(),
        {
          address: ACTUATOR_CHANNEL,
          index: 3,
          type: 'SWITCH_VIRTUAL_RECEIVER',
          dataPoints: [hmDataPoint({ parameter: 'STATE', type: 'BOOL', value: false })],
        },
        {
          address: second,
          index: 4,
          type: 'SWITCH_VIRTUAL_RECEIVER',
          dataPoints: [hmDataPoint({ parameter: 'STATE', type: 'BOOL', value: false })],
        },
      ],
    }),
    entities: [
      hmSwitchEntity({ device: ADDRESS, channel: ACTUATOR_CHANNEL }),
      hmSwitchEntity({ device: ADDRESS, channel: second }),
    ],
  }
}

/** Buttons only: no actuator. */
export function buttonsOnlyFixture(): { device: HmDevice; entities: readonly HmCustomEntity[] } {
  return {
    device: hmDevice({ address: ADDRESS, type: 'HmIP-WRC2', channels: [keyChannel()] }),
    entities: [],
  }
}
