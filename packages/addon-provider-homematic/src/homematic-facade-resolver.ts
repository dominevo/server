import type { DeviceFault } from '@dominevo/types'
import type { HmSysVar, Homematic } from 'nodehomematic'
import type { SysVarOption } from './ccu/ccu-system-variables.js'
import type { RadioActivityTracker } from './homematic-radio-silent.js'
import { clearStoredKeyLinkStates } from './devices/hm-key-link-states.js'
import { clearCcuCallLimiters } from './hm-ccu-call-limiter.js'
import type { HmIntegrationManager } from './homematic-integration-manager.js'

/**
 * The part of a session the devices read: its state and the connection it runs
 * with. Both the real {@link HmIntegrationManager} and test fakes satisfy it.
 */
export type HmSessionView = Pick<
  HmIntegrationManager,
  'getInfo' | 'getConnection' | 'isUnconfirmed'
>

/**
 * Per-integration registry that device classes use to reach the live
 * `Homematic` facade (and the session state) of their CCU.
 *
 * The kernel constructs device classes through the `deviceClasses` map with
 * only a `DeviceContext` — it cannot thread the facade in as a constructor
 * arg. The connection lives on the INTEGRATION, so the CCU box and every device
 * adopted from it resolve the same session by `integrationId`. A device
 * persisted without an `integrationId` cannot be attributed to a CCU and
 * resolves nothing.
 */
export class HmFacadeResolver {
  readonly #facades: Map<string, Homematic> = new Map()
  readonly #sessions: Map<string, HmSessionView> = new Map()
  /** Per-integration state-change fan-out (connect, disconnect, error). */
  readonly #snapshotSubs: Map<string, Set<() => void>> = new Map()

  /** Per-integration stamps of the real radio events (`radio-silent`). */
  readonly #radioActivity: Map<string, RadioActivityTracker> = new Map()
  /** The faults the gateway device last published, for the CCU page's overview. */
  readonly #gatewayFaults: Map<string, readonly DeviceFault[] | null> = new Map()

  /** Per-integration post-write re-read of the gateway's faults, registered by the gateway device. */
  readonly #gatewayRefreshers: Map<string, () => Promise<void>> = new Map()

  /** The system variables of the last CCU read that ANSWERED, per integration (planning#970). */
  readonly #sysVars: Map<string, readonly HmSysVar[]> = new Map()
  readonly #sysVarSubs: Map<string, Set<(vars: readonly HmSysVar[]) => void>> = new Map()
  /** The operator's pick list per integration; absent = not read yet (never "none picked"). */
  readonly #sysVarPicks: Map<string, readonly string[]> = new Map()
  #catalogSink: ((integrationId: string, options: readonly SysVarOption[]) => void) | null = null

  /**
   * The gateway's hub read ANSWERED with these variables: remember them for a
   * child created later and fan them out to the children. One CCU read serves
   * every variable device. A read that failed never calls this (D49).
   */
  setSystemVariables(integrationId: string, vars: readonly HmSysVar[]): void {
    this.#sysVars.set(integrationId, vars)
    for (const cb of [...(this.#sysVarSubs.get(integrationId) ?? [])]) {
      try {
        cb(vars)
      } catch {
        // best-effort: one bad subscriber must not starve the others
      }
    }
  }

  /** The variables of the last answered read, or `null` before any read answered. */
  systemVariables(integrationId: string): readonly HmSysVar[] | null {
    return this.#sysVars.get(integrationId) ?? null
  }

  onSystemVariables(integrationId: string, cb: (vars: readonly HmSysVar[]) => void): () => void {
    let set = this.#sysVarSubs.get(integrationId)
    if (!set) {
      set = new Set()
      this.#sysVarSubs.set(integrationId, set)
    }
    set.add(cb)
    return () => {
      this.#sysVarSubs.get(integrationId)?.delete(cb)
    }
  }

  /** The operator's pick list, as the integration's settings hold it now. Announces the change. */
  setSysVarPicks(integrationId: string, picks: readonly string[]): void {
    const before = this.#sysVarPicks.get(integrationId)
    this.#sysVarPicks.set(integrationId, picks)
    if (before !== undefined && before.join('\n') === picks.join('\n')) return
    this.emitSnapshot(integrationId)
  }

  /** `null` until the settings were read: the pick list is unknown, which is not "nothing picked". */
  sysVarPicks(integrationId: string): readonly string[] | null {
    return this.#sysVarPicks.get(integrationId) ?? null
  }

  /** The addon offers the way to store the names the operator may pick from. */
  setSysVarCatalogSink(
    sink: ((integrationId: string, options: readonly SysVarOption[]) => void) | null,
  ): void {
    this.#catalogSink = sink
  }

  offerSysVarCatalog(integrationId: string, options: readonly SysVarOption[]): void {
    this.#catalogSink?.(integrationId, options)
  }

  /** The gateway device offers its fault re-read; returns the unregister fn. */
  setGatewayRefresher(integrationId: string, refresh: () => Promise<void>): () => void {
    this.#gatewayRefreshers.set(integrationId, refresh)
    return () => {
      if (this.#gatewayRefreshers.get(integrationId) === refresh) {
        this.#gatewayRefreshers.delete(integrationId)
      }
    }
  }

  /** Re-read the gateway's faults and resolve when published; a no-op when no gateway is adopted. */
  async refreshGateway(integrationId: string): Promise<void> {
    await this.#gatewayRefreshers.get(integrationId)?.()
  }

  /** CCU addresses of the adopted devices of an integration, set by the addon. */
  #adoptedSource: ((integrationId: string) => Promise<ReadonlySet<string> | null>) | null = null

  setAdoptedAddressSource(
    source: ((integrationId: string) => Promise<ReadonlySet<string> | null>) | null,
  ): void {
    this.#adoptedSource = source
  }

  /** The adopted addresses, or `null` when nobody can say (then no message is judged unadopted). */
  async adoptedAddresses(integrationId: string): Promise<ReadonlySet<string> | null> {
    return this.#adoptedSource === null ? null : this.#adoptedSource(integrationId)
  }

  /** Publish the radio-event tracker of an integration (a fresh one per facade). */
  setRadioActivity(integrationId: string, tracker: RadioActivityTracker | null): void {
    if (tracker === null) this.#radioActivity.delete(integrationId)
    else this.#radioActivity.set(integrationId, tracker)
  }

  radioActivity(integrationId: string): RadioActivityTracker | null {
    return this.#radioActivity.get(integrationId) ?? null
  }

  /** The gateway device records what it published; read by the overview, never the other way. */
  setGatewayFaults(integrationId: string, faults: readonly DeviceFault[] | null): void {
    this.#gatewayFaults.set(integrationId, faults)
  }

  /** `null` is unknown: nothing was published yet, or the last reading had no answering source. */
  gatewayFaults(integrationId: string): readonly DeviceFault[] | null {
    return this.#gatewayFaults.get(integrationId) ?? null
  }

  /** Publish or remove the facade for an integration id. `null` removes the entry. */
  set(integrationId: string, facade: Homematic | null): void {
    if (facade === null) {
      this.#facades.delete(integrationId)
      this.#radioActivity.delete(integrationId)
      this.#gatewayFaults.delete(integrationId)
      this.#sysVars.delete(integrationId)
      return
    }
    this.#facades.set(integrationId, facade)
  }

  /** The live facade for an integration id, or null when unknown / absent / not running. */
  get(integrationId?: string | null): Homematic | null {
    if (integrationId === undefined || integrationId === null) return null
    return this.#facades.get(integrationId) ?? null
  }

  /** Publish or remove the session (state + connection) for an integration id. */
  setSession(integrationId: string, session: HmSessionView | null): void {
    if (session === null) {
      this.#sessions.delete(integrationId)
      return
    }
    this.#sessions.set(integrationId, session)
  }

  /** The session of an integration, or null when it is not registered. */
  getSession(integrationId?: string | null): HmSessionView | null {
    if (integrationId === undefined || integrationId === null) return null
    return this.#sessions.get(integrationId) ?? null
  }

  /** Whether nobody can say if this value is still true (see `HmUnconfirmedValues`). */
  isUnconfirmed(integrationId: string | undefined, dataPointId: string): boolean {
    return this.getSession(integrationId)?.isUnconfirmed(dataPointId) ?? false
  }

  /** Subscribe a device to the state changes of one integration. Returns an unsubscribe fn. */
  onSnapshot(integrationId: string, cb: () => void): () => void {
    let set = this.#snapshotSubs.get(integrationId)
    if (!set) {
      set = new Set()
      this.#snapshotSubs.set(integrationId, set)
    }
    set.add(cb)
    return () => {
      const current = this.#snapshotSubs.get(integrationId)
      current?.delete(cb)
      if (current && current.size === 0) this.#snapshotSubs.delete(integrationId)
    }
  }

  /** Fan one state change out to every subscribed device of an integration. */
  emitSnapshot(integrationId: string): void {
    const set = this.#snapshotSubs.get(integrationId)
    if (!set) return
    for (const cb of [...set]) {
      try {
        cb()
      } catch {
        // best-effort — one bad subscriber must not starve the others
      }
    }
  }

  /** Remove everything (called on full shutdown). */
  clear(): void {
    clearCcuCallLimiters()
    this.#facades.clear()
    this.#radioActivity.clear()
    this.#gatewayFaults.clear()
    this.#gatewayRefreshers.clear()
    this.#sysVars.clear()
    this.#sysVarSubs.clear()
    this.#sysVarPicks.clear()
    this.#catalogSink = null
    this.#adoptedSource = null
    this.#sessions.clear()
    this.#snapshotSubs.clear()
    clearStoredKeyLinkStates()
  }
}

/** The single in-process resolver shared between the integration and its devices. */
export const homematicFacades = new HmFacadeResolver()
