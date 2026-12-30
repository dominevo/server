/**
 * One board an earlier version of its addon adopted, on a hub that was just updated (planning#1462).
 *
 *   REAL: the device-manager addon with its fold autopilot over the sqlite-backed row store, the kernel's
 *   device API (register, rebuild, late reconcile), the capability registry, the event bus and the
 *   board's own device classes.
 *
 *   FAKE: the board's network session, the RPC hop (`api` calls the real providers), the addon's restore
 *   and `reloadDevice` (the two calls `BaseDeviceProvider` makes), and one owner of references.
 */
import {
  type AddonApi,
  ALL_CAPABILITY_DEFINITIONS,
  type DeviceManagerApi,
  type DeviceRepointInput,
  type DeviceRepointResult,
  DeviceType,
  EventCategory,
  type IDevice,
  type IScopedLogger,
} from '@dominevo/types'
import { vi } from 'vitest'
import { entity, FakeLink } from '../../../../../addon-provider-esphome/src/__tests__/fake-link.js'
import { EspContainerDevice } from '../../../../../addon-provider-esphome/src/devices/esp-container-device.js'
import { readBoardParts } from '../../../../../addon-provider-esphome/src/esphome-board-controls.js'
import { espLinkHub } from '../../../../../addon-provider-esphome/src/esphome-link-hub.js'
import { SystemEventBus } from '../../../events/system-event-bus.js'
import { CapabilityRegistry } from '../../../kernel/capability-registry.js'
import { DeviceRegistry } from '../../../kernel/device-registry.js'
import { createBrokerDeviceManagerApi } from '../../../kernel/moleculer/device-cap-proxy.js'
import { type FakeHook, fakeHook, type Harness, setup } from './device-manager-harness.js'
import { readDeviceRow, readDeviceRows } from './settings-store-api.js'

const ADDON = 'provider-esphome'
const OWNER = 'core-blocks'
const BROKER = 'esp_updated'
const BOARD = `esp:${BROKER}:board`

const boardLink = (): FakeLink =>
  new FakeLink(
    [
      entity({ id: 'switch-relay', type: 'switch', name: 'Relay' }),
      entity({ id: 'button-restart', type: 'button', name: 'Restart' }),
    ],
    [],
  )

function recordingLogger(lines: string[]): IScopedLogger {
  const say = (message: string): void => {
    lines.push(message)
  }
  const logger: IScopedLogger = {
    debug: say,
    info: say,
    warn: say,
    error: say,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** The RPC hop: every call lands on the real provider, but the methods in `failing`. */
function apiOver(dm: Harness, failing: ReadonlySet<string>): AddonApi {
  const leaf = (ns: string, method: string) => {
    const run = async (input: unknown): Promise<unknown> => {
      if (failing.has(method)) throw new Error('store busy')
      const target =
        ns === 'deviceManager' ? dm.provider : ns === 'deviceState' ? dm.deviceState : undefined
      const fn: unknown = target === undefined ? undefined : Reflect.get(target, method)
      if (typeof fn !== 'function') throw new Error(`no provider serves ${ns}.${method}`)
      return await fn.call(target, input)
    }
    return { query: run, mutate: run }
  }
  const handler: ProxyHandler<Record<string, unknown>> = {
    get: (_t, ns) =>
      typeof ns !== 'string'
        ? undefined
        : new Proxy(
            {},
            { get: (_u, method) => (typeof method === 'string' ? leaf(ns, method) : undefined) },
          ),
  }
  // Documented type boundary: a test double at the generated AddonApi seam.
  return new Proxy({}, handler) as unknown as AddonApi
}

export interface UpdatedBoardWorld {
  readonly dm: Harness
  readonly devices: DeviceManagerApi
  readonly owner: FakeHook
  /** The hub methods that do not answer now. */
  readonly failing: Set<string>
  /** What the kernel, the board and its children logged. */
  readonly lines: readonly string[]
  readonly boardId: number
  readonly relayId: number
  readonly buttonId: number
  /** The addon starts on the stored rows, the board still away. */
  restore(): Promise<void>
  /** The board answers: every device of it is told, then its container, as the addon does. */
  connect(): void
  disconnect(): void
  /** The owner that waits announces itself. */
  ownerReady(): void
  board(): IDevice | null
  row(): Promise<Record<string, unknown>>
  childStableIds(): Promise<readonly unknown[]>
}

/** `ownerMs`: how long the owner takes for each call. */
export async function updatedBoardWorld(ownerMs: number): Promise<UpdatedBoardWorld> {
  const lines: string[] = []
  const logger = recordingLogger(lines)
  const bus = new SystemEventBus()
  const capabilities = new CapabilityRegistry(logger)
  for (const def of ALL_CAPABILITY_DEFINITIONS) capabilities.declareCapability(def)
  capabilities.ready()

  const owner = fakeHook(OWNER)
  owner.answerRepoint = async (_input: DeviceRepointInput): Promise<DeviceRepointResult> => {
    await new Promise((resolve) => setTimeout(resolve, ownerMs))
    return { read: 'ok', error: null, references: [] }
  }
  owner.answerUse = () => ({ read: 'ok', error: null, references: [] })

  const dm = await setup({
    capabilityRegistry: capabilities,
    eventBus: bus,
    localNodeId: 'hub',
    hooks: [owner],
  })
  const registry = new DeviceRegistry()
  const failing = new Set<string>()
  const devices = createBrokerDeviceManagerApi({
    api: apiOver(dm, failing),
    addonId: ADDON,
    nodeId: `hub/${ADDON}`,
    logger,
    eventBus: bus,
    registry,
    capabilityRegistry: capabilities,
  })
  const build = async (): Promise<void> => {
    await devices.create(BOARD, EspContainerDevice, {}, null)
  }
  const boardId = await devices.allocateDeviceId(BOARD)
  capabilities.registerProvider('device-provider', ADDON, {
    reloadDevice: async () => {
      if (registry.getById(boardId) !== null) await devices.decommission(boardId)
      await build()
      return { deviceId: boardId }
    },
  })

  // The rows as 0.1.13 left them: the controls and the form are stored, the version of the rule is not.
  const link = boardLink()
  const { controls, otherMainParts } = readBoardParts({
    link,
    brokerId: BROKER,
    irServices: 'auto',
    stored: [],
    absorbedKey: null,
    sameBoard: true,
  })
  await dm.provider.registerDevice({
    addonId: ADDON,
    stableId: BOARD,
    id: boardId,
    type: DeviceType.Container,
    name: 'Desk plug',
    parentDeviceId: null,
    config: {},
    forms: {
      forms: [{ key: 'switch-relay', type: DeviceType.Switch, label: 'Relay' }],
      automatic: 'container',
    },
  })
  await dm.provider.persistConfig({
    deviceId: boardId,
    data: {
      brokerId: BROKER,
      system: 'esphome',
      controls,
      otherMainParts,
      macAddress: 'aa:bb:cc:00:00:01',
    },
  })
  const child = async (key: string, type: DeviceType, name: string): Promise<number> => {
    const stableId = `${BOARD}-${key}`
    const id = await devices.allocateDeviceId(stableId)
    await dm.provider.registerDevice({
      addonId: ADDON,
      stableId,
      id,
      type,
      name,
      parentDeviceId: boardId,
      config: {},
    })
    await dm.provider.applyInitialMeta({ deviceId: id, linkDeviceId: boardId })
    return id
  }
  const relayId = await child('switch-relay', DeviceType.Switch, 'Relay')
  const buttonId = await child('button-restart', DeviceType.Button, 'Restart')

  return {
    dm,
    devices,
    owner,
    failing,
    lines,
    boardId,
    relayId,
    buttonId,
    restore: build,
    connect() {
      espLinkHub.attach(BROKER, boardLink())
      const live = registry.getAllForAddon(ADDON)
      for (const device of live) if (device instanceof EspContainerDevice) device.markOnline(true)
      for (const device of live) if (device instanceof EspContainerDevice) device.onBoardConnected()
    },
    disconnect: () => espLinkHub.detach(BROKER),
    ownerReady() {
      bus.emit({
        id: 'owner-ready',
        timestamp: new Date(),
        source: { type: 'addon', id: OWNER },
        category: EventCategory.SystemReadyState,
        data: {
          capName: 'device-removal-hook',
          scope: { type: 'global' },
          state: 'ready',
          generation: 1,
          sourceNodeId: 'hub',
        },
      })
    },
    board: () => registry.getById(boardId),
    row: async () => await readDeviceRow(dm.settingsStore, boardId),
    childStableIds: async () =>
      (await readDeviceRows(dm.settingsStore))
        .filter((row) => row['parentDeviceId'] === boardId)
        .map((row) => row['stableId']),
  }
}

/** Let `ms` pass on the fake clock, with everything that becomes due in it. */
export const pass = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms)
}
