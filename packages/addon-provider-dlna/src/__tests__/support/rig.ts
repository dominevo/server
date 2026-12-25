import {
  createEvent,
  type DeviceContext,
  DeviceType,
  type EventCategory,
  type IDeviceRuntimeState,
  type IDeviceStateRefreshProvider,
  type IMediaPlayerProvider,
  type IScopedLogger,
  type MediaPlayerStatus,
  type SystemEvent,
} from '@dominevo/types'
import type { DlnaDeviceConfig } from '../../config.js'
import { DlnaPlayerDevice } from '../../devices/dlna-player-device.js'
import type { DlnaTiming } from '../../devices/dlna-timing.js'
import type { FakeRenderer } from './fake-renderer.js'

/** The real waits, about fifty times shorter. */
export const FAST: DlnaTiming = {
  startingMs: 15,
  activeMs: 20,
  missingMs: 20,
  offAfterMs: 80,
  playWaitMs: 300,
  seekWaitMs: 300,
}

export interface LogLine {
  readonly msg: string
  readonly opts: unknown
}

export function recordingLogger(lines: LogLine[]): IScopedLogger {
  const rec = (msg: string, opts?: unknown): void => {
    lines.push({ msg, opts })
  }
  const logger: IScopedLogger = {
    debug: rec,
    info: rec,
    warn: rec,
    error: rec,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

export interface Rig {
  readonly device: DlnaPlayerDevice
  readonly logs: LogLine[]
  readonly persisted: Record<string, unknown>[]
  readonly slices: MediaPlayerStatus[]
  readonly player: IMediaPlayerProvider
  slice(): MediaPlayerStatus
  /** The core's scheduled look (`device-state-refresh`). */
  look(): Promise<void>
  /** What the device asked of the core's scheduler. */
  readonly policies: unknown[]
  /** What the device told the hub it is. */
  readonly declared: unknown[]
  toggle(category: EventCategory.DeviceEnabled | EventCategory.DeviceDisabled): void
}

export function configOf(tv: FakeRenderer): DlnaDeviceConfig {
  return { udn: tv.udn, host: '127.0.0.1', location: tv.location, model: 'TV 1' }
}

/** Stub boundary: the real DeviceContext is far wider than the members the device reads. */
export function rig(
  config: DlnaDeviceConfig,
  options: { disabled?: boolean; timing?: Partial<DlnaTiming> } = {},
): Rig {
  const logs: LogLine[] = []
  const persisted: Record<string, unknown>[] = []
  const slices: MediaPlayerStatus[] = []
  const policies: unknown[] = []
  const declared: unknown[] = []
  const providers = new Map<string, unknown>()
  const handlers = new Map<string, Set<(e: SystemEvent) => void>>()
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: 41,
    stableId: `dlna:${config.udn}`,
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.MediaPlayer,
      name: 'Living room TV',
      location: null,
      disabled: options.disabled ?? false,
      addonId: 'provider-dlna',
      metadata: {},
    },
    persistedConfig: config,
    initialRuntimeState: {},
    logger: recordingLogger(logs),
    eventBus: {
      emit: () => undefined,
      getRecent: () => [],
      subscribe: (filter: { category: string }, cb: (e: SystemEvent) => void) => {
        const set = handlers.get(filter.category) ?? new Set()
        set.add(cb)
        handlers.set(filter.category, set)
        return () => set.delete(cb)
      },
    },
    persistConfig: async (data: Record<string, unknown>) => {
      persisted.push(data)
    },
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (
      cap: { name: string; runtimeState?: unknown },
      provider: unknown,
      registration?: { stateRefresh?: unknown },
    ) => {
      providers.set(cap.name, provider)
      if (registration?.stateRefresh !== undefined) policies.push(registration.stateRefresh)
      if (cap.runtimeState && runtime)
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
    },
    devices: {},
    api: {
      deviceManager: {
        setIdentifiers: { mutate: async (input: unknown) => void declared.push(input) },
      },
    },
  } as unknown as DeviceContext
  const device = new DlnaPlayerDevice(ctx, { ...FAST, ...options.timing })
  const write = device.runtimeState.setCapState.bind(device.runtimeState)
  device.runtimeState.setCapState = (name, value) => {
    write(name, value)
    const now = device.runtimeState.getCapState<MediaPlayerStatus>('media-player')
    if (now !== undefined && now !== null) slices.push(now)
  }
  return {
    device,
    logs,
    persisted,
    slices,
    policies,
    declared,
    look: async () => {
      const core = providers.get('device-state-refresh') as IDeviceStateRefreshProvider
      await core.refresh({ deviceId: 41, deviceIds: [41], reason: 'schedule' })
    },
    player: providers.get('media-player') as IMediaPlayerProvider,
    slice: () => {
      const now = device.runtimeState.getCapState<MediaPlayerStatus>('media-player')
      if (now === undefined || now === null) throw new Error('no slice')
      return now
    },
    toggle: (category) => {
      const event = createEvent(
        category,
        { type: 'core', id: 'kernel' },
        { deviceId: 41, integrationId: 'provider-dlna' },
      )
      for (const cb of handlers.get(category) ?? []) cb(event)
    },
  }
}
