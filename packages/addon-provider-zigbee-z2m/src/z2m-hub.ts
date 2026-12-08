/**
 * The sessions of every Zigbee2MQTT integration of this process, and who listens to them. A device
 * (or the integration's Gateway) subscribes by `(integrationId, ieee)` and keeps its subscription
 * across a reconnect, a changed endpoint and a session that does not exist yet: the subscription is
 * the hub's, never the session's. A subscriber is told what is already known the moment it joins.
 */
import type { IScopedLogger } from '@dominevo/types'
import type { Z2mConnection, Z2mEndpoint, Z2mSocketFactory, Z2mTimers } from './z2m-client.js'
import type { Z2mBridgeInfo, Z2mDevice, Z2mState } from './z2m-protocol.js'
import type { MeshJoinEvent } from '@dominevo/types'
import { type Z2mJoinEvent, Z2mSession } from './z2m-session.js'
import type { HeldMap } from './z2m-mesh.js'
import type { Z2mRename } from './z2m-rename.js'

/** How many join steps one window keeps; the oldest drop first. */
export const Z2M_JOIN_EVENTS_MAX = 50

export interface Z2mDeviceListener {
  /** The device's entry in the server's table; null when the server no longer lists it. */
  readonly device: (device: Z2mDevice | null) => void
  /** `delta` is what the message carried (empty on a replay); an event is read from it, never from `state`. */
  readonly state: (state: Z2mState, delta: Z2mState) => void
  readonly availability: (online: boolean) => void
}

export interface Z2mLinkListener {
  readonly connection: (state: Z2mConnection) => void
  readonly bridge: (info: Z2mBridgeInfo | null, online: boolean | null) => void
  readonly devices: (devices: ReadonlyMap<string, Z2mDevice>) => void
  readonly renamed?: (renames: readonly Z2mRename[]) => void
}

export interface Z2mConnectOptions {
  readonly factory?: Z2mSocketFactory
  readonly timers?: Z2mTimers
  readonly backoffBaseMs?: number
  readonly backoffMaxMs?: number
}

/** Where the last network map survives a restart; failures are the caller's to log (the map is a cache). */
export interface HeldMapStore {
  load(integrationId: string): Promise<HeldMap | null>
  save(integrationId: string, held: HeldMap): Promise<void>
}

function key(integrationId: string, ieee: string): string {
  return `${integrationId}\0${ieee}`
}

export class Z2mHub {
  private readonly sessions = new Map<string, Z2mSession>()
  private readonly deviceListeners = new Map<string, Set<Z2mDeviceListener>>()
  private readonly linkListeners = new Map<string, Set<Z2mLinkListener>>()

  private readonly bound = new Map<string, number>()
  private readonly held = new Map<string, HeldMap>()
  private readonly mapListeners = new Map<string, Set<() => void>>()
  /** The router a join window is bound to (Dominevo device id), by integration; absent = any router. */
  private readonly joinVia = new Map<string, number>()
  /** What joined or left since the window of each integration last opened, oldest first. */
  private readonly joinEvents = new Map<string, readonly MeshJoinEvent[]>()
  private mapStore: HeldMapStore | null = null
  private mapStoreFailed: ((integrationId: string, error: unknown) => void) | null = null

  /** Persist every held map through `store`; `onFailure` is told when a save fails. */
  useMapStore(
    store: HeldMapStore | null,
    onFailure: ((integrationId: string, error: unknown) => void) | null = null,
  ): void {
    this.mapStore = store
    this.mapStoreFailed = onFailure
  }

  /** Load the persisted map of an integration unless a fresher one is already held. */
  async restoreMap(integrationId: string): Promise<void> {
    const store = this.mapStore
    if (store === null || this.held.has(integrationId)) return
    try {
      const stored = await store.load(integrationId)
      if (stored !== null && !this.held.has(integrationId)) this.held.set(integrationId, stored)
    } catch (err: unknown) {
      this.mapStoreFailed?.(integrationId, err)
    }
  }

  joinViaOf(integrationId: string): number | null {
    return this.joinVia.get(integrationId) ?? null
  }

  setJoinVia(integrationId: string, deviceId: number | null): void {
    if (deviceId === null) this.joinVia.delete(integrationId)
    else this.joinVia.set(integrationId, deviceId)
  }

  recordJoin(integrationId: string, event: Z2mJoinEvent, at: number): void {
    const next: MeshJoinEvent = {
      nodeKey: event.ieee,
      label: event.name,
      stage: event.stage,
      at,
      ...(event.error === undefined ? {} : { error: event.error }),
    }
    const held = this.joinEvents.get(integrationId) ?? []
    this.joinEvents.set(integrationId, [...held, next].slice(-Z2M_JOIN_EVENTS_MAX))
  }

  joinEventsOf(integrationId: string): readonly MeshJoinEvent[] {
    return this.joinEvents.get(integrationId) ?? []
  }

  /** A new window starts a new list. */
  clearJoinEvents(integrationId: string): void {
    this.joinEvents.delete(integrationId)
  }

  /** Remember which Dominevo device is the node `ieee` of an integration (for the network page). */
  bindDevice(integrationId: string, ieee: string, deviceId: number): void {
    this.bound.set(key(integrationId, ieee), deviceId)
  }

  /** Forget the binding, only when it still names `deviceId` (a rebound ieee is not undone). */
  unbindDevice(integrationId: string, ieee: string, deviceId: number): void {
    const k = key(integrationId, ieee)
    if (this.bound.get(k) === deviceId) this.bound.delete(k)
  }

  deviceIdOf(integrationId: string, ieee: string): number | null {
    return this.bound.get(key(integrationId, ieee)) ?? null
  }

  /** The Dominevo id of the integration's Gateway (the device the coordinator is bound to), once known. */
  gatewayDeviceIdOf(integrationId: string): number | null {
    const coordinator = this.sessions.get(integrationId)?.bridgeInfo?.coordinator?.ieee_address
    return coordinator === undefined ? null : this.deviceIdOf(integrationId, coordinator)
  }

  /**
   * The log tags for a line about `ieee`: its own device, else the integration's Gateway. `null`
   * only before the first bridge/info bound the Gateway.
   */
  tagsFor(integrationId: string, ieee: string | null): { readonly deviceId: number } | null {
    const own = ieee === null ? null : this.deviceIdOf(integrationId, ieee)
    const deviceId = own ?? this.gatewayDeviceIdOf(integrationId)
    return deviceId === null ? null : { deviceId }
  }

  ieeeOf(integrationId: string, deviceId: number): string | null {
    const prefix = integrationId + '\0'
    for (const [k, id] of this.bound) {
      if (id === deviceId && k.startsWith(prefix)) return k.slice(prefix.length)
    }
    return null
  }

  heldMap(integrationId: string): HeldMap | null {
    return this.held.get(integrationId) ?? null
  }

  /** Told whenever a map is held (a scan landed): a node's parent may have moved. */
  subscribeMap(integrationId: string, listener: () => void): () => void {
    const set = this.mapListeners.get(integrationId) ?? new Set<() => void>()
    set.add(listener)
    this.mapListeners.set(integrationId, set)
    return () => {
      set.delete(listener)
      if (set.size === 0) this.mapListeners.delete(integrationId)
    }
  }

  holdMap(integrationId: string, map: HeldMap): void {
    this.held.set(integrationId, map)
    for (const listener of this.mapListeners.get(integrationId) ?? []) listener()
    void this.mapStore?.save(integrationId, map).catch((err: unknown) => {
      this.mapStoreFailed?.(integrationId, err)
    })
  }

  /** The integrations whose session is open. */
  sessionIds(): readonly string[] {
    return [...this.sessions.keys()]
  }

  session(integrationId: string): Z2mSession | null {
    return this.sessions.get(integrationId) ?? null
  }

  /** Open the session of an integration, replacing a previous one (a changed endpoint). */
  connect(
    integrationId: string,
    endpoint: Z2mEndpoint,
    logger: IScopedLogger,
    options: Z2mConnectOptions = {},
  ): Z2mSession {
    this.disconnect(integrationId)
    const session = new Z2mSession({
      integrationId,
      endpoint,
      logger,
      ...options,
      sink: {
        join: (event) => this.recordJoin(integrationId, event, Date.now()),
        connection: (state) => {
          for (const l of this.linkListeners.get(integrationId) ?? []) l.connection(state)
        },
        bridge: (info, online) => {
          for (const l of this.linkListeners.get(integrationId) ?? []) l.bridge(info, online)
        },
        devices: (table) => this.onTable(integrationId, table),
        renamed: (renames) => {
          for (const l of this.linkListeners.get(integrationId) ?? []) l.renamed?.(renames)
        },
        state: (ieee, state, delta) => {
          for (const l of this.deviceListeners.get(key(integrationId, ieee)) ?? []) {
            l.state(state, delta)
          }
        },
        availability: (ieee, online) => {
          for (const l of this.deviceListeners.get(key(integrationId, ieee)) ?? []) {
            l.availability(online)
          }
        },
      },
    })
    this.sessions.set(integrationId, session)
    session.start()
    return session
  }

  disconnect(integrationId: string): void {
    const session = this.sessions.get(integrationId)
    if (session === undefined) return
    session.stop()
    this.sessions.delete(integrationId)
  }

  disconnectAll(): void {
    for (const id of [...this.sessions.keys()]) this.disconnect(id)
  }

  subscribeDevice(integrationId: string, ieee: string, listener: Z2mDeviceListener): () => void {
    const k = key(integrationId, ieee)
    const set = this.deviceListeners.get(k) ?? new Set<Z2mDeviceListener>()
    set.add(listener)
    this.deviceListeners.set(k, set)
    const session = this.sessions.get(integrationId)
    if (session !== null && session !== undefined) {
      const device = session.deviceOf(ieee)
      if (session.deviceTable().size > 0) listener.device(device)
      const state = session.stateOf(ieee)
      if (state !== null) listener.state(state, {})
      const online = session.availabilityOf(ieee)
      if (online !== null) listener.availability(online)
    }
    return () => {
      set.delete(listener)
      if (set.size === 0) this.deviceListeners.delete(k)
    }
  }

  subscribeLink(integrationId: string, listener: Z2mLinkListener): () => void {
    const set = this.linkListeners.get(integrationId) ?? new Set<Z2mLinkListener>()
    set.add(listener)
    this.linkListeners.set(integrationId, set)
    const session = this.sessions.get(integrationId)
    if (session !== undefined) {
      listener.connection(session.connection)
      listener.bridge(session.bridgeInfo, session.isBridgeOnline)
      if (session.deviceTable().size > 0) listener.devices(session.deviceTable())
    }
    return () => {
      set.delete(listener)
      if (set.size === 0) this.linkListeners.delete(integrationId)
    }
  }

  private onTable(integrationId: string, table: ReadonlyMap<string, Z2mDevice>): void {
    for (const l of this.linkListeners.get(integrationId) ?? []) l.devices(table)
    const prefix = integrationId + '\0'
    for (const [k, listeners] of this.deviceListeners) {
      if (!k.startsWith(prefix)) continue
      const device = table.get(k.slice(prefix.length)) ?? null
      for (const l of listeners) l.device(device)
    }
  }
}

/** The process-wide hub. */
export const z2mHub = new Z2mHub()
