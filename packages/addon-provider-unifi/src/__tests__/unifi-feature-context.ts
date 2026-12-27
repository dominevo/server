/** The context a UniFi feature device is built with in the specs: only what the device reads. */
import {
  type DeviceContext,
  type DeviceType,
  type IDeviceRuntimeState,
  type IScopedLogger,
} from '@dominevo/types'
import { vi } from 'vitest'

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

export interface FeatureContextParts {
  readonly type: DeviceType
  readonly persistedConfig: Readonly<Record<string, unknown>>
  readonly metadata?: Readonly<Record<string, unknown>>
  /** The slices kept from before a restart, by capability. */
  readonly initialRuntimeState?: Readonly<Record<string, unknown>>
}

export function featureContext(parts: FeatureContextParts) {
  const setMetadata = vi.fn(async () => undefined)
  let runtime: IDeviceRuntimeState | null = null
  // A DeviceContext is the kernel's own object; this supplies only what the device reads.
  const ctx = {
    id: 5884,
    stableId: 'unifi:u1:feature',
    parentDeviceId: 5876,
    deviceMeta: {
      type: parts.type,
      name: 'Feature',
      location: null,
      disabled: false,
      addonId: 'provider-unifi',
      metadata: parts.metadata ?? {},
    },
    persistedConfig: parts.persistedConfig,
    initialRuntimeState: parts.initialRuntimeState ?? {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    unregisterNativeCap: vi.fn(),
    api: { deviceManager: { setMetadata: { mutate: setMetadata } } },
    logger: quiet,
  } as unknown as DeviceContext
  return { ctx, setMetadata }
}
