import {
  deviceStateRefreshCapability,
  eventEmitterCapability,
  EventCategory,
  createEvent,
  errMsg,
  conventionalEventVocabulary,
  type EventEmitterStatus,
  type DevicePrincipal,
  type EventFire,
  type LockOperation,
  DeviceFeature,
  type DeviceContext,
  type InferNativeProvider,
  type LockControlStatus,
  type ConfigUISchemaWithValues,
  type IDeviceRuntimeState,
  hydrateSchema,
} from '@dominevo/types'
import { CAP_SLICE_NAME, isKnownCap } from './matter-endpoint-cap-names.js'
import { MatterCapRegistrar } from './matter-endpoint-caps.js'
import { MatterLockRegistrar } from './matter-endpoint-lock.js'
import type { MatterBehaviorFacts, MatterBehaviorHost } from './matter-endpoint-types.js'
import { MatterChangeStamps } from '../matter-change-stamp.js'
import { matterCommands, matterNodes, type CachedAttribute } from '../matter-gateway.js'
import type { MatterAttributeReport, MatterEventReport } from '../matter-controller.js'
import {
  decodeMatterEvent,
  LOCK_EVENT_TYPES,
  SWITCH_EVENT_TYPES,
  type DecodedLockUserChange,
  type LockPrincipalDraft,
} from '../matter-event-decode.js'
import { LockUserNameCache, userNameOfResponse } from '../matter-lock-user-names.js'
import { LockPersonNames } from '../matter-lock-person-names.js'
import { matterLockPorts } from '../matter-lock-ports.js'
import { decodeMatterAttribute, MatterAttributeId } from '../matter-attr-decode.js'
import {
  isLeakEndpoint,
  MatterClusterId,
  type MatterEndpointCap,
} from '../matter-cluster-mapping.js'
import {
  buildLockSettingsSchema,
  lockSettingValues,
  planLockSettingsWrite,
  type LockAttributeReader,
} from '../matter-lock-settings.js'

/** DoorState attribute values that also fire an event (the DoorStateChange decode drops them). */
const DOOR_FAULT_EVENT: ReadonlyMap<number, string> = new Map([
  [2, 'door-jammed'],
  [3, 'door-forced-open'],
  [5, 'door-ajar'],
])

/** The fastest the core re-reads a lock that has no LockState yet. */
const LOCK_REFRESH_MIN_INTERVAL_MS = 15_000

/** An event older than this on arrival is a resubscribe replay, not news. */
const EVENT_MAX_AGE_MS = 10 * 60_000

/** The lock events that are an OPERATION of the bolt, and what each one did. */
const LOCK_OPERATION_OF_EVENT: ReadonlyMap<string, LockOperation['operation']> = new Map([
  ['locked', 'lock'],
  ['unlocked', 'unlock'],
  ['unlatched', 'unlatch'],
])

/** The user slot a draft names; `null` = none (or not a slot number). */
function slotOf(draft: LockPrincipalDraft | undefined): number | null {
  if (draft === undefined || draft.userRef === null) return null
  const slot = Number(draft.userRef)
  return Number.isInteger(slot) && slot > 0 ? slot : null
}

/**
 * One Matter endpoint's behaviour, mounted by `MatterEndpointDevice` for an
 * accessory child and by a folded node device for the lock it became
 * (planning#1204). Registers the typed caps
 * derived from the endpoint's clusters and routes outbound commands to the live
 * controller through the {@link matterCommands} sink.
 *
 * Inbound attribute reports: on activate the device subscribes to the shared
 * {@link matterNodes} resolver's report stream (filtered to its own
 * node/endpoint) and decodes each report via {@link decodeMatterAttribute} into
 * the matching cap's runtime-state slice — OnOff→switch, LevelControl→brightness,
 * BooleanState→contact, Occupancy→motion, *Measurement→sensors,
 * Thermostat→climate-control, ElectricalPower/Energy→power-meter. Until a report
 * arrives, each cap reads its cold-start default.
 */
export class MatterEndpointBehavior {
  private readonly brokerId: string
  private readonly nodeId: string
  private readonly endpointId: number
  private readonly powerSourceEndpointId: number | undefined
  private readonly lockUnbolting: boolean
  private readonly caps: readonly MatterEndpointCap[]
  private readonly capRegistrar: MatterCapRegistrar
  private readonly lockRegistrar: MatterLockRegistrar
  private readonly registeredCaps: Set<MatterEndpointCap> = new Set()
  private reportUnsub: (() => void) | null = null
  private eventUnsub: (() => void) | null = null
  private presenceUnsub: (() => void) | null = null
  /** What BooleanState means here: a door contact or a leak/rain detector. */
  readonly runtimeState: IDeviceRuntimeState
  private readonly booleanState: 'contact' | 'flood'
  private readonly stamps = new MatterChangeStamps((cap) =>
    this.runtimeState.getCapState(CAP_SLICE_NAME[cap]),
  )
  /** A real BatPercentRemaining was seen: the level-only enum must not overwrite it. */
  private batteryPercentSeen = false
  private eventSeq = 0
  private eventCount = 0
  /** The lock's own user names (D224); `null` on an endpoint that is not a lock. */
  private readonly lockUsers: LockUserNameCache | null
  /** The names Dominevo gives the lock's users, which win over the lock's own. */
  private readonly people: LockPersonNames | null
  /** Fires waiting for a name; while there is one, every later fire waits behind it. */
  private pendingFires = 0
  private fireTail: Promise<void> = Promise.resolve()

  constructor(
    private readonly host: MatterBehaviorHost,
    readonly ctx: DeviceContext,
    facts: MatterBehaviorFacts,
  ) {
    const persisted = facts.persisted
    const derived = facts.derived
    this.runtimeState = host.runtimeState
    this.brokerId = persisted.brokerId
    this.nodeId = persisted.nodeId
    this.endpointId = persisted.endpointId
    this.capRegistrar = new MatterCapRegistrar({
      ctx,
      runtimeState: host.runtimeState,
      invoke: (clusterId, commandName, args) => this.invoke(clusterId, commandName, args),
    })
    // The parent node's CURRENT entry wins over this child's spawn-time config: a
    // restored child keeps the config row it was first spawned with, and the
    // endpoint facts (feature map, folded battery) arrived after that.
    this.powerSourceEndpointId = derived
      ? derived.powerSourceEndpointId
      : persisted.powerSourceEndpointId
    this.lockUnbolting = (derived ? derived.lockUnbolting : persisted.lockUnbolting) === true
    this.caps = (derived ? derived.capabilities : persisted.capabilities).filter(isKnownCap)
    this.lockUsers = this.caps.includes('lock-control') ? this.newLockUserNames() : null
    this.people = this.caps.includes('lock-control')
      ? new LockPersonNames({
          deviceId: host.id,
          ports: () => matterLockPorts.current(),
          logger: ctx.logger,
          lastEvent: () => matterNodes.lastEventNumberOf(this.brokerId, this.nodeId),
          holderOf: (slot) => this.lockRegistrar.holderOf(slot),
        })
      : null
    this.lockRegistrar = new MatterLockRegistrar({
      ctx,
      runtimeState: host.runtimeState,
      deviceId: host.id,
      brokerId: this.brokerId,
      nodeId: this.nodeId,
      endpointId: this.endpointId,
      lockUnbolting: this.lockUnbolting,
      lockUsers: this.lockUsers,
      people: this.people,
      codeRequired: () => this.lockCodeRequired(),
      registerStateRefresh: () => this.registerLockStateRefresh(),
      invoke: (clusterId, commandName, args) => this.invoke(clusterId, commandName, args),
    })
    this.booleanState = isLeakEndpoint({
      deviceTypeIds: persisted.deviceTypeIds,
    })
      ? 'flood'
      : 'contact'
    // A lock keeps the base `device-status` PRESUMPTION (`unknown: true`) until
    // its first LockState reading lands (`endLockPresumption`); a node the
    // gateway already knows is unreachable is offline either way.
    const nodeOnline = matterNodes.getNode(this.brokerId, this.nodeId)?.online
    // Every other device keeps the same presumption while the node's first contact is
    // still running (`online` null): never a bare true before an attempt resolved.
    if (nodeOnline === false || (nodeOnline === true && !this.caps.includes('lock-control'))) {
      this.host.online = nodeOnline
      this.presenceResolved = true
    }
  }

  /**
   * A cover advertises `cover-stoppable` (WindowCovering `stopMotion` is
   * mandatory). A lock's PIN requirement is slice state (`codeRequired`, #459).
   */
  get features(): readonly DeviceFeature[] {
    return [
      ...(this.caps.includes('cover') ? [DeviceFeature.CoverStoppable] : []),
      ...(this.caps.includes('lock-control') && this.lockUnbolting ? [DeviceFeature.LockOpen] : []),
    ]
  }

  /**
   * The lock's own settings (wrong-code limit, keypad disable time, operating mode, auto-relock,
   * one-touch locking, sound volume), offered only where the lock reports the attribute. The
   * values are read off what the node reported (the lock is the authority, D62); none is stored.
   */
  settingsSchema(): ConfigUISchemaWithValues | null {
    if (!this.caps.includes('lock-control')) return null
    const read = this.doorLockReader()
    const schema = buildLockSettingsSchema(read)
    return schema === null ? null : hydrateSchema(schema, lockSettingValues(read))
  }

  /**
   * A lock setting is a Matter attribute write, refused by name when the lock lacks the attribute,
   * may not write it, or the value is out of range. Nothing is written when any key is refused.
   */
  async applySettingsPatch(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const plan = this.caps.includes('lock-control')
      ? planLockSettingsWrite(patch, this.doorLockReader())
      : null
    if (plan !== null && plan.refused.length > 0) {
      const detail = plan.refused.map((r) => `${r.key} (${r.reason})`).join(', ')
      this.ctx.logger.warn('Matter lock settings write refused', {
        tags: { deviceId: this.host.id },
        meta: {
          nodeId: this.nodeId,
          endpointId: this.endpointId,
          refused: detail,
        },
      })
      throw new Error(`matter-broker: lock settings refused: ${detail}`)
    }
    for (const write of plan?.writes ?? []) {
      await matterCommands.write(this.brokerId, {
        nodeId: this.nodeId,
        endpointId: this.endpointId,
        clusterId: MatterClusterId.DoorLock,
        attributeId: write.attributeId,
        attributeName: write.attributeName,
        value: write.value,
      })
      this.ctx.logger.info('Matter lock setting written', {
        tags: { deviceId: this.host.id },
        meta: {
          nodeId: this.nodeId,
          attribute: write.attributeName,
          value: write.value,
        },
      })
    }
    const handled = new Set(plan?.handled ?? [])
    return Object.fromEntries(Object.entries(patch).filter(([key]) => !handled.has(key)))
  }

  private doorLockReader(): LockAttributeReader {
    return (attributeId) =>
      matterNodes.getAttribute(
        this.brokerId,
        this.nodeId,
        this.endpointId,
        MatterClusterId.DoorLock,
        attributeId,
      )
  }

  /** The first LockState reading (live or replayed from the gateway cache) arrived. */
  private lockReadSeen = false
  /** The node itself gave this device a LockState (not a value kept on disk). */
  private lockStateRead = false
  /** A jam the DoorLockAlarm / DoorState reported; only a Locked / Unlocked LockState clears it. */
  private jamLatched = false
  private notFullyLockedActive = false
  private lastDoorState: number | null = null

  /** The node's first contact answer (online or offline) already reached this device. */
  private presenceResolved = false

  activate(): void {
    for (const cap of this.caps) {
      this.stamps.remember(cap)
      this.registerCap(cap)
      this.registeredCaps.add(cap)
    }
    this.reportUnsub = matterNodes.onAttributeReport((brokerId, _report, entry) => {
      this.applyReport(brokerId, entry, false)
    })
    // Reports recorded BEFORE this device existed (the controller's initial
    // read at subscribe) are not re-emitted when unchanged: replay the gateway
    // cache through the same decode path so no slice stays at its COLD seed.
    for (const cached of matterNodes.cachedAttributesOf(this.brokerId, this.nodeId)) {
      this.applyReport(this.brokerId, cached, true)
    }
    this.eventUnsub = matterNodes.onEvent((brokerId, event) => {
      this.applyEvent(brokerId, event)
    })
    // An unreachable node is offline. Its last slice (a lock that read
    // "locked") is a memory, not a fact, and must not be presented as one.
    this.presenceUnsub = matterNodes.onNodePresence((brokerId, nodeId, online) => {
      if (brokerId !== this.brokerId || nodeId !== this.nodeId) return
      this.applyPresence(online)
    })
    // A presence event fired between construction and this registration had no listener:
    // apply the CURRENT presence through the same path (the lock gate included) instead of
    // waiting for the next reconcile (planning#1303).
    const current = matterNodes.getNode(this.brokerId, this.nodeId)?.online
    if (typeof current === 'boolean') {
      const before = this.host.online
      this.applyPresence(current)
      if (this.host.online !== before) {
        this.ctx.logger.info('Matter endpoint presence replayed on activate', {
          tags: { deviceId: this.host.id },
          meta: { online: current },
        })
      }
    }
  }

  /** The one place a node presence answer lands: the listener and the activate replay. */
  private applyPresence(online: boolean | null): void {
    // Unknown (first contact still running) changes nothing: the presumption stays.
    if (online === null) return
    // A reachable node is not a lock reading: while the lock has no
    // LockState, an online event must not end the presumption (an offline
    // event always applies). Returning from offline restores the presumed
    // status, not a plain `online: true`.
    if (online && this.caps.includes('lock-control') && !this.lockReadSeen) {
      this.ctx.logger.debug('Matter lock presence online ignored: no LockState read yet', {
        tags: { deviceId: this.host.id },
      })
      if (this.host.online === false) {
        this.runtimeState.setCapState('device-status', {
          online: true,
          lastChangedAt: Date.now(),
          unknown: true,
        })
      }
      return
    }
    // The first real answer always lands, even when it equals the presumed value.
    if (this.host.online !== online || !this.presenceResolved) this.host.markOnline(online)
    this.presenceResolved = true
    if (online) this.lockRegistrar.considerUserTable(null)
  }

  deactivate(): void {
    if (this.reportUnsub !== null) {
      this.reportUnsub()
      this.reportUnsub = null
    }
    this.eventUnsub?.()
    this.eventUnsub = null
    this.presenceUnsub?.()
    this.presenceUnsub = null
  }

  /** Decode a live report into the owning cap's runtime-state slice. */
  private applyReport(brokerId: string, entry: CachedAttribute, replayed: boolean): void {
    const { report } = entry
    if (brokerId !== this.brokerId) return
    if (report.nodeId !== this.nodeId) return
    const fromFoldedPowerSource =
      this.powerSourceEndpointId !== undefined &&
      report.endpointId === this.powerSourceEndpointId &&
      report.clusterId === MatterClusterId.PowerSource
    if (report.endpointId !== this.endpointId && !fromFoldedPowerSource) return
    // Neither a replayed entry nor a value kept on disk is news: it logs at debug, not on every restart.
    const replay = replayed || !entry.confirmed
    const decoded = decodeMatterAttribute({
      clusterId: report.clusterId,
      attributeId: report.attributeId,
      value: report.value,
      booleanState: this.booleanState,
      at: entry.recordedAt,
    })
    if (decoded === null) return
    if (decoded.detail === 'pin-required' || decoded.detail === 'pin-not-required') {
      const next = decoded.detail === 'pin-required'
      if (next !== this.lockCodeRequired()) {
        this.ctx.logger[replay ? 'debug' : 'info']('Matter lock PIN requirement changed', {
          tags: { deviceId: this.host.id },
          meta: {
            nodeId: this.nodeId,
            endpointId: this.endpointId,
            pinRequired: next,
          },
        })
      }
    } else if (decoded.detail === 'not-fully-locked') {
      // Once per transition: the lock re-reports the value on every subscription tick.
      if (!this.notFullyLockedActive) {
        this.ctx.logger[replay ? 'debug' : 'info']('Matter lock not fully locked', {
          tags: { deviceId: this.host.id },
          meta: { nodeId: this.nodeId, endpointId: this.endpointId },
        })
      }
    } else if (decoded.detail !== undefined) {
      this.ctx.logger[replay ? 'debug' : 'info']('Matter lock detail', {
        tags: { deviceId: this.host.id },
        meta: {
          nodeId: this.nodeId,
          endpointId: this.endpointId,
          detail: decoded.detail,
        },
      })
    }
    if (report.attributeId === MatterAttributeId.LockState) {
      this.notFullyLockedActive = decoded.detail === 'not-fully-locked'
    }
    if (entry.confirmed) this.trackJamAndDoor(report, decoded, replay)
    if (!this.registeredCaps.has(decoded.cap)) return
    if (Object.keys(decoded.patch).length === 0) return
    const firstLockState =
      report.attributeId === MatterAttributeId.LockState &&
      report.clusterId === MatterClusterId.DoorLock &&
      entry.confirmed &&
      !this.lockStateRead
    if (firstLockState) this.lockStateRead = true
    // A jam the alarm reported outlives a NotFullyLocked report (a half-engaged bolt); the first
    // reading then says the lock really is jammed.
    const jammed = decoded.detail === 'not-fully-locked' && this.jamLatched
    if (jammed && !firstLockState) return
    if (decoded.detail === 'battery-percent') this.batteryPercentSeen = true
    if (decoded.detail === 'battery-level-only' && this.batteryPercentSeen) return
    const level = jammed ? { ...decoded.patch, state: 'jammed' } : decoded.patch
    const patch = this.stamps.stamp(decoded.cap, level, entry)
    if (patch === null) {
      this.ctx.logger.debug('Matter value kept on disk not applied: not confirmed by the node', {
        tags: { deviceId: this.host.id },
        meta: { nodeId: this.nodeId, cap: decoded.cap },
      })
      return
    }
    this.runtimeState.patchCapState(CAP_SLICE_NAME[decoded.cap], {
      ...this.unreadMotion(decoded.cap),
      ...patch,
    })
    this.endLockPresumption(decoded.cap, decoded.patch)
  }

  /** Motion has no slice until its first reading: that patch carries the other fields. */
  private unreadMotion(cap: MatterEndpointCap): Readonly<Record<string, unknown>> {
    return cap === 'motion' && this.runtimeState.getCapState('motion') === undefined
      ? { lastDetectedAt: null, autoClearAfterMs: null }
      : {}
  }

  /**
   * Jam bookkeeping and the door faults an attribute carries alone. A definite
   * LockState (Locked / Unlocked / Unlatched) clears a latched jam; DoorJammed
   * latches one. DoorJammed / DoorForcedOpen / DoorAjar fire an event when the
   * attribute CHANGES to them (the first live report after boot counts: a real
   * fault the operator wants to know), never for a replayed cache entry: the
   * DoorStateChange event decode drops those three, so one change fires once.
   */
  private trackJamAndDoor(
    report: MatterAttributeReport,
    decoded: { readonly detail?: string | undefined },
    replay: boolean,
  ): void {
    if (report.clusterId !== MatterClusterId.DoorLock) return
    if (report.attributeId === MatterAttributeId.LockState) {
      if (decoded.detail !== 'not-fully-locked') this.jamLatched = false
      return
    }
    if (report.attributeId !== MatterAttributeId.DoorState) return
    const raw = typeof report.value === 'number' ? report.value : null
    if (raw === null) return
    const changed = this.lastDoorState !== raw
    this.lastDoorState = raw
    if (raw === 2) this.jamLatched = true
    const token = DOOR_FAULT_EVENT.get(raw)
    if (token === undefined || !changed || replay) return
    this.emitFire(token, {}, Date.now())
  }

  /**
   * The core's state refresh (D1062) for a lock: HOW to read, never WHEN. The
   * read replays the gateway cache through the normal decode path; it answers
   * only when a LockState is held. With none (cache empty, node unreachable)
   * it FAILS, so the scheduler keeps the lock awaiting its first read (D1099)
   * and the hub does not end the presumption with a plain `online: true`.
   */
  private registerLockStateRefresh(): void {
    const provider: InferNativeProvider<typeof deviceStateRefreshCapability> = {
      refresh: async () => {
        if (!this.lockReadSeen) {
          for (const cached of matterNodes.cachedAttributesOf(this.brokerId, this.nodeId)) {
            this.applyReport(this.brokerId, cached, true)
          }
        }
        if (!this.lockReadSeen) {
          throw new Error(
            `matter lock ${this.nodeId}:${this.endpointId}: no LockState read yet — the lock stays awaiting its first read`,
          )
        }
        return { ok: true }
      },
      resubscribe: async () => ({ ok: true }),
    }
    this.ctx.registerNativeCap(deviceStateRefreshCapability, provider, {
      stateRefresh: {
        integrationId: this.brokerId,
        minIntervalMs: LOCK_REFRESH_MIN_INTERVAL_MS,
        batch: false,
        push: 'none',
        answersWith: 'lock-control',
      },
    })
  }

  /**
   * A lock's COLD seed (`unlocked`, stamp 0) is a placeholder the cap schema
   * requires, not a reading. Until the first LockState lands the device keeps
   * the base `device-status` PRESUMPTION (`unknown: true`, D1099); that first
   * state ends it, with the node's real reachability (D393). Other caps keep
   * the presumption the hub resolves on its own.
   */
  private endLockPresumption(cap: string, patch: Readonly<Record<string, unknown>>): void {
    if (cap !== 'lock-control' || patch['state'] === undefined) return
    if (this.lockReadSeen) return
    this.lockReadSeen = true
    const online = matterNodes.getNode(this.brokerId, this.nodeId)?.online
    this.host.markOnline(online ?? true)
    // Only a node KNOWN to be reachable: a read that cannot land would cost the lock its day.
    if (online === true) this.lockRegistrar.considerUserTable(null)
  }

  /**
   * A Matter event becomes an `event-emitter` fire on the bus. Everything that
   * does not become one is logged with its reason (D391): a keypad unlock that
   * silently vanished would read as "nobody opened the door".
   */
  private applyEvent(brokerId: string, event: MatterEventReport): void {
    if (brokerId !== this.brokerId) return
    if (event.nodeId !== this.nodeId || event.endpointId !== this.endpointId) return
    const tags = { deviceId: this.host.id }
    const meta = {
      nodeId: this.nodeId,
      endpointId: this.endpointId,
      eventId: event.eventId,
    }
    const decoded = decodeMatterEvent({
      clusterId: event.clusterId,
      eventId: event.eventId,
      value: event.value,
    })
    // Before the age gate: who holds a slot is a fact of the lock, not news. A change heard an
    // hour late is still why the name of that slot is wrong.
    if (decoded.kind === 'user-change') {
      this.applyUserChange(decoded, event, meta)
      return
    }
    if (event.timestampMs !== null && Date.now() - event.timestampMs > EVENT_MAX_AGE_MS) {
      this.ctx.logger.info('Matter event dropped: older than the replay window', {
        tags,
        meta: { ...meta, ageMs: Date.now() - event.timestampMs },
      })
      return
    }
    if (decoded.kind === 'event' && decoded.eventType === 'alarm-jammed')
      this.latchJamFromAlarm(event)
    if (!this.registeredCaps.has('event-emitter')) {
      this.ctx.logger.debug('Matter event dropped: endpoint has no event-emitter', { tags, meta })
      return
    }
    if (decoded.kind === 'dropped') {
      this.ctx.logger.info('Matter event dropped: ' + decoded.reason, {
        tags,
        meta,
      })
      return
    }
    this.fireNamed(
      decoded.eventType,
      decoded.data,
      event.timestampMs ?? Date.now(),
      decoded.principal,
    )
  }

  /** Not an access event: the lock's user table changed. */
  private applyUserChange(
    change: DecodedLockUserChange,
    event: MatterEventReport,
    meta: Readonly<Record<string, unknown>>,
  ): void {
    // The cached name of that slot may be stale: ask again on the next use.
    this.lockUsers?.invalidate(change.userIndex)
    if (change.holderChanged === true) {
      this.people?.forget(change.userIndex, { at: event.timestampMs, event: event.eventNumber })
    }
    this.ctx.logger.debug('Matter lock user table changed: cached name dropped', {
      tags: { deviceId: this.host.id },
      meta: { ...meta, userIndex: change.userIndex, holderChanged: change.holderChanged === true },
    })
  }

  /**
   * Fire with the user's name. A name already known goes out at once; one that needs a read (an
   * account's display name, or the first use of the store) waits for it, bounded, and later
   * fires stay behind it so the order is the lock's.
   */
  private fireNamed(
    eventType: string,
    data: Readonly<Record<string, unknown>>,
    at: number,
    draft: LockPrincipalDraft | undefined,
  ): void {
    const slot = slotOf(draft)
    const people = this.people
    const now =
      slot === null || people === null ? { ready: true as const, name: null } : people.nameNow(slot)
    if (now.ready && this.pendingFires === 0) {
      this.emitFire(eventType, data, at, this.principalOf(draft, slot, now.name))
      return
    }
    this.pendingFires += 1
    // Whatever fails here, the fires behind it still go out: a rejected tail would hold every
    // later operation of this lock until a restart.
    this.fireTail = this.fireTail.then(async () => {
      try {
        const name = slot === null || people === null ? null : await people.nameOf(slot)
        this.emitFire(eventType, data, at, this.principalOf(draft, slot, name))
      } catch (err: unknown) {
        this.ctx.logger.warn('Matter lock event could not be recorded', {
          tags: { deviceId: this.host.id },
          meta: { nodeId: this.nodeId, endpointId: this.endpointId, eventType, error: errMsg(err) },
        })
      } finally {
        this.pendingFires -= 1
      }
    })
  }

  /** DoorLockAlarm LockJammed: the authoritative jam signal. Stays until a LockState clears it. */
  private latchJamFromAlarm(event: MatterEventReport): void {
    this.jamLatched = true
    if (!this.registeredCaps.has('lock-control')) return
    const now = Date.now()
    // Replayed before the lock was read, it may be old: it is shown, and the reading that
    // follows is still compared with the restored state. After a reading it happened since then.
    const ownTime = event.timestampMs === null ? null : Math.min(event.timestampMs, now)
    const patch =
      event.origin === 'read' && !this.lockStateRead
        ? this.stamps.stampReplayed('lock-control', { state: 'jammed' }, ownTime)
        : this.stamps.stamp(
            'lock-control',
            { state: 'jammed', lastChangedAt: now },
            { changedAt: now, confirmed: true },
          )
    if (patch !== null) this.runtimeState.patchCapState(CAP_SLICE_NAME['lock-control'], patch)
  }

  private emitFire(
    eventType: string,
    data: Readonly<Record<string, unknown>>,
    timestamp: number,
    principal?: DevicePrincipal,
  ): void {
    if (!this.registeredCaps.has('event-emitter')) return
    const fire: EventFire = {
      deviceId: this.host.id,
      eventType,
      data: { ...data },
      timestamp,
      seq: ++this.eventSeq,
      ...(principal !== undefined ? { principal } : {}),
    }
    this.ctx.eventBus.emit(
      createEvent(
        EventCategory.EventEmitted,
        {
          type: 'device',
          id: this.host.stableId,
          deviceId: this.host.id,
          addonId: this.ctx.deviceMeta.addonId,
        },
        fire,
      ),
    )
    this.eventCount += 1
    this.runtimeState.setCapState('event-emitter', this.eventStatus(fire))
    this.recordLastOperation(eventType, principal ?? null, fire.timestamp)
  }

  /**
   * THE resolution of who a lock names (D1303), frozen now: the name Dominevo gives the user,
   * else the lock's own, else `null` (a slot with no name). The lock's own never delays the
   * fire: a miss is looked up in the background, for the next operation.
   */
  private principalOf(
    draft: LockPrincipalDraft | undefined,
    slot: number | null,
    given: string | null,
  ): DevicePrincipal | undefined {
    if (draft === undefined) return undefined
    if (slot === null) return { ...draft, name: null }
    const reading = this.lockRegistrar.considerUserTable(slot)
    if (given !== null) return { ...draft, name: given }
    // A table read is on its way and brings the name: do not wake the lock a second time.
    const own = reading ? this.lockUsers?.peek(slot) : this.lockUsers?.nameFor(slot)
    return { ...draft, name: own ?? null }
  }

  /**
   * The lock slice's `lastOperation`, from the same event as the fire: a fire is droppable
   * telemetry (D8), the slice is what a reader asks. Only an operation that happened counts
   * (a refusal or a user event is not one).
   */
  private recordLastOperation(
    eventType: string,
    principal: DevicePrincipal | null,
    at: number,
  ): void {
    if (!this.registeredCaps.has('lock-control')) return
    const operation = LOCK_OPERATION_OF_EVENT.get(eventType)
    if (operation === undefined) return
    const lastOperation: LockOperation = { operation, at, principal }
    this.runtimeState.patchCapState('lock-control', { lastOperation })
  }

  private newLockUserNames(): LockUserNameCache {
    return new LockUserNameCache({
      lookup: async (userIndex) =>
        userNameOfResponse(await this.invoke(MatterClusterId.DoorLock, 'getUser', { userIndex })),
      onFailure: (userIndex, error) => {
        this.ctx.logger.warn('Matter lock user name lookup failed; not asked again for a while', {
          tags: { deviceId: this.host.id },
          meta: {
            nodeId: this.nodeId,
            endpointId: this.endpointId,
            userIndex,
            error,
          },
        })
      },
      onResolved: (userIndex, named) => {
        this.ctx.logger.debug('Matter lock user name looked up', {
          tags: { deviceId: this.host.id },
          meta: {
            nodeId: this.nodeId,
            endpointId: this.endpointId,
            userIndex,
            named,
          },
        })
      },
    })
  }

  /** The event tokens this endpoint can fire, by the cluster it carries. */
  private eventTypes(): readonly string[] {
    return this.caps.includes('lock-control') ? LOCK_EVENT_TYPES : SWITCH_EVENT_TYPES
  }

  private eventStatus(lastEvent: EventFire | null): EventEmitterStatus {
    const types = this.eventTypes()
    return {
      eventTypes: [...types],
      vocabulary: conventionalEventVocabulary(types),
      lastEvent,
      eventCountSinceStart: this.eventCount,
    }
  }

  /** Invoke a cluster command on this endpoint via the live controller. */
  private async invoke(
    clusterId: number,
    commandName: string,
    args?: Record<string, unknown>,
  ): Promise<unknown> {
    return matterCommands.invoke(this.brokerId, {
      nodeId: this.nodeId,
      endpointId: this.endpointId,
      clusterId,
      commandName,
      ...(args !== undefined ? { args } : {}),
    })
  }

  private registerCap(cap: MatterEndpointCap): void {
    switch (cap) {
      case 'switch':
        return this.capRegistrar.registerSwitch()
      case 'brightness':
        return this.capRegistrar.registerBrightness()
      case 'color':
        return this.capRegistrar.registerColor()
      case 'lock-control':
        return this.lockRegistrar.registerLock()
      case 'cover':
        return this.capRegistrar.registerCover()
      case 'contact':
        return this.capRegistrar.registerContact()
      case 'motion':
        return this.capRegistrar.registerMotion()
      case 'temperature-sensor':
        return this.capRegistrar.registerTemperatureSensor()
      case 'humidity-sensor':
        return this.capRegistrar.registerHumiditySensor()
      case 'pressure-sensor':
        return this.capRegistrar.registerPressureSensor()
      case 'ambient-light-sensor':
        return this.capRegistrar.registerAmbientLightSensor()
      case 'battery':
        return this.capRegistrar.registerBattery()
      case 'button':
        return this.capRegistrar.registerButton()
      case 'flood':
        return this.capRegistrar.registerFlood()
      case 'smoke':
        return this.capRegistrar.registerSmoke()
      case 'carbon-monoxide':
        return this.capRegistrar.registerCarbonMonoxide()
      case 'air-quality-sensor':
        return this.capRegistrar.registerAirQuality()
      case 'valve':
        return this.capRegistrar.registerValve()
      case 'event-emitter':
        return this.registerEventEmitter()
      case 'climate-control':
        return this.capRegistrar.registerClimateControl()
      case 'power-meter':
        return this.capRegistrar.registerPowerMeter()
    }
  }

  // ── Actionable caps ────────────────────────────────────────────────────

  /** The lock slice's `codeRequired` — what commands read; `null` until reported. */
  private lockCodeRequired(): boolean | null {
    return this.runtimeState.getCapState<LockControlStatus>('lock-control')?.codeRequired ?? null
  }

  // ── Read-only sensor caps ──────────────────────────────────────────────

  private registerEventEmitter(): void {
    const provider: InferNativeProvider<typeof eventEmitterCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<EventEmitterStatus>('event-emitter') ??
        this.eventStatus(null),
    }
    this.ctx.registerNativeCap(eventEmitterCapability, provider)
    this.runtimeState.setCapState('event-emitter', this.eventStatus(null))
  }
}

export type {
  MatterBehaviorFacts,
  MatterBehaviorHost,
  MatterBehaviorPersisted,
  MatterEndpointDerivedFacts,
} from './matter-endpoint-types.js'
