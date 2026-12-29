/**
 * One CCU session for the specs of what a device hears and says: the REAL registry and manager,
 * and the addon's own sweeps in the addon's own order. Only the library is a stub.
 */
import { vi } from 'vitest'
import type { HomematicConfig } from '../config.js'
import { HmClientRegistry, START_RETRY_DELAYS_MS } from '../homematic-client-registry.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { HmIntegrationManager } from '../homematic-integration-manager.js'
import {
  type OfflineTarget,
  setIntegrationDevicesOnline,
} from '../homematic-integration-offline.js'
import { type FacadeHandle, INTEGRATION_ID } from './hm-container-fold-harness.js'
import { RecordingLogger } from './recording-logger.js'

/** The library puts this name before the interface in every id. */
export const CENTRAL = 'central'

const connection = (host: string): HomematicConfig => ({
  host,
  enableHmipRf: true,
  enableBidcosRf: false,
  enableGroups: true,
  enableBidcosWired: true,
  username: '',
  password: '',
  callbackHost: '',
  callbackPort: 2128,
  tls: false,
})

/** What the next library finds, and how it is built from that. */
export interface LibrarySource<T> {
  readonly found: T
  readonly build: (found: T) => FacadeHandle
}

/** How long a request to an interface that is away waits before it gives up. */
const SILENCE_MS = 5_000

export interface Session<T> {
  /** The interfaces that do not answer right now, by name. */
  readonly away: Set<string>
  /** The CCU as the next library finds it. */
  readonly ccu: { reachable: boolean; found: T }
  readonly registry: HmClientRegistry
  /** Every library the session built, in order. */
  readonly libraries: FacadeHandle[]
  /** The devices the addon sweeps when the session comes and goes. */
  readonly devices: OfflineTarget[]
  readonly connect: (host: string) => Promise<void>
  /**
   * The running library reports one interface: the session hears it first, as in production. Alone it
   * is NOT what an outage looks like: the library reports the interfaces one after another
   * (`runLibraryChecks`).
   */
  readonly tell: (interfaceName: string, state: 'CONNECTED' | 'RECONNECTING' | 'FAILED') => void
  /** The running library reports an error of the session. */
  readonly fail: (error: Error) => void
}

export function openSession<T>(reachable: boolean, source: LibrarySource<T>): Session<T> {
  const ccu = { reachable, found: source.found }
  const away = new Set<string>()
  const libraries: FacadeHandle[] = []
  const devices: OfflineTarget[] = []
  const sessionListeners = new Set<(arg: unknown) => void>()
  const errorListeners = new Set<(arg: unknown) => void>()
  const registry = new HmClientRegistry(new RecordingLogger(), {
    onConnected: (id) => void setIntegrationDevicesOnline(devices, id, true),
    onDisconnected: (id) => void setIntegrationDevicesOnline(devices, id, false),
    makeManager: (opts) =>
      new HmIntegrationManager({
        ...opts,
        askInterface: async (_connection, name) => {
          if (!away.has(name)) return true
          await new Promise((resolve) => setTimeout(resolve, SILENCE_MS))
          return false
        },
        makeFacade: () => {
          const library = source.build(ccu.found)
          libraries.push(library)
          homematicFacades.set(opts.id, library.facade)
          return {
            start: async () => {
              if (!ccu.reachable) throw new Error('connect ECONNREFUSED')
            },
            stop: async () => undefined,
            devices: () => library.facade.devices(),
            on: (name, cb) => {
              if (name === 'valueChanged') return library.facade.on('valueChanged', cb)
              const heard = name === 'error' ? errorListeners : sessionListeners
              heard.add(cb)
              return () => void heard.delete(cb)
            },
          }
        },
      }),
  })
  return {
    away,
    ccu,
    registry,
    libraries,
    devices,
    connect: (host) => registry.upsert(INTEGRATION_ID, 'CCU', connection(host)),
    fail: (error) => {
      for (const cb of [...errorListeners]) cb(error)
    },
    tell: (interfaceName, state) => {
      for (const cb of [...sessionListeners]) {
        cb({ interfaceId: `${CENTRAL}-${interfaceName}`, state })
      }
      libraries.at(-1)?.tellConnection()
    },
  }
}

export function last<T>(session: Session<T>): FacadeHandle {
  const library = session.libraries.at(-1)
  if (library === undefined) throw new Error('the session built no library')
  return library
}

/** The CCU answers at the next retry of the session. */
export async function ccuComesBack<T>(session: Session<T>, found: T): Promise<void> {
  session.ccu.reachable = true
  session.ccu.found = found
  await vi.advanceTimersByTimeAsync(START_RETRY_DELAYS_MS[0] ?? 0)
}
