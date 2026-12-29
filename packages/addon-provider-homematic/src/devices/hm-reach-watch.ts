import type { DeviceStatus, IDeviceRuntimeState, IScopedLogger } from '@dominevo/types'
import type { HmDevice, Homematic, ValueChangedEvent, ValueUnreadEvent } from 'nodehomematic'
import {
  type HmReachability,
  REACHABILITY_PARAM,
  reachabilityPoint,
  readReachability,
} from '../homematic-diagnostics-mapping.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { deviceLink, type HmInterfaceLink, worstLink } from '../homematic-interface-link.js'

/** The device a {@link HmReachWatch} speaks for: a container, a folded one, or a child. */
export interface HmReachOwner {
  readonly id: number
  readonly ctx: { readonly logger: IScopedLogger }
  readonly runtimeState: Pick<IDeviceRuntimeState, 'getCapState' | 'setCapState'>
  markOnline(online: boolean): void
}

/**
 * `not-listed`: the CCU is connected and does not know the device. `interface-down`: the CCU lost
 * the interface the device is on, so what it last said of the device is old. `not-read`: a value
 * that has to be known is not, or nobody can say whether it is still true.
 */
type HmReachReading = HmReachability | 'not-listed' | 'interface-down'

/** A value of the device, as an event tells it; `null` when it is no longer known. */
export type HmValueNews = Pick<ValueChangedEvent, 'channel' | 'parameter' | 'value'>

/** The state the owner shows, as the library holds it; an owner without one has none. */
export interface HmStateReading {
  /** The library lists the state of the owner on this device but nobody can vouch for a reading. */
  stateUnread(device: HmDevice): boolean
  /** This news says that the state is not known. */
  saysUnknown(news: HmValueNews): boolean
}

/**
 * The ONE place that decides whether a Homematic device answers: the interface of the CCU it is on
 * is connected AND the CCU can reach the device. The container, a folded device and every child own
 * one, so they agree on that (planning#1717). Whether the state each shows is known is its own: a
 * lock can be not confirmed beside a child that is.
 *
 * The owner passes every `markOnline(true)` through {@link verdict}, so the sweep of a CCU that
 * came back cannot revive a device out of reach. Only `device-status` is written: the last state a
 * device told, and its time, stay as they are.
 */
export class HmReachWatch {
  private facade: Homematic | null = null
  private facadeUnsubs: readonly (() => void)[] = []
  private snapshotUnsub: (() => void) | null = null
  private lastLogged: HmReachReading | null = null
  private unidentifiedLogged = false

  constructor(
    private readonly owner: HmReachOwner,
    private readonly address: string,
    private readonly integrationId: string | undefined,
    /** Every value of the device, for an owner that reads its other flags too. */
    private readonly onDeviceEvent: (news: HmValueNews) => void = () => undefined,
    private readonly state: HmStateReading | null = null,
  ) {}

  /** Listen, now and on every later library or state of the session, and take the present answer. */
  start(): void {
    if (this.integrationId === undefined || this.snapshotUnsub !== null) return
    this.snapshotUnsub = homematicFacades.onSnapshot(this.integrationId, () => this.refresh())
    this.refresh()
  }

  stop(): void {
    this.snapshotUnsub?.()
    this.snapshotUnsub = null
    this.unbind()
  }

  /**
   * What an "online" for this device is worth: `false` when the CCU cannot reach it, `null` when
   * nobody can say yet. That confirms nothing: the device is then PRESUMED online, written here, so
   * it neither counts as answering over an outage nor stays offline until the flag is read.
   */
  verdict(): boolean | null {
    const reading = this.reading()
    if (reading === 'interface-down') {
      this.log(reading, 'homematic device: offline, its CCU interface is not connected')
      return false
    }
    if (reading === 'unreachable' || reading === 'not-listed') {
      this.log(reading, 'homematic device: offline, the CCU cannot reach it')
      return false
    }
    if (reading === 'not-read') {
      this.log(reading, 'homematic device: online not confirmed, reachability or state not read')
      this.presume()
      return null
    }
    this.lastLogged = null
    return true
  }

  /** The device as the library holds it now; `null` when it is not listed or its interface is down. */
  heardDevice(): HmDevice | null {
    const devices = homematicFacades.get(this.integrationId)?.devices() ?? []
    const device = devices.find((candidate) => candidate.address === this.address)
    return device === undefined || this.interfaceLink(device) === 'down' ? null : device
  }

  private refresh(): void {
    this.bind()
    // An interface that is down concerns its devices whatever the session says.
    if (this.sessionStatus() === 'connected' || this.reading() === 'interface-down') {
      this.owner.markOnline(true)
    }
  }

  /** Listen on the library of the session; a no-op while there is none, or on the same one. */
  bind(): void {
    const facade = homematicFacades.get(this.integrationId)
    if (facade === null || facade === this.facade) return
    this.unbind()
    this.facade = facade
    this.facadeUnsubs = [
      facade.on('valueChanged', (event) => this.onValue(event)),
      facade.on('valueUnread', (event) => this.onUnread(event)),
      facade.on('valueConfirmed', (event) => this.onValue(event)),
      facade.on('deviceAdded', (event) => this.onListed(event.device)),
      facade.on('deviceUpdated', (event) => this.onListed(event.device)),
      facade.on('deviceRemoved', (event) => this.onListed(event.device)),
    ]
  }

  private unbind(): void {
    for (const unsub of this.facadeUnsubs) unsub()
    this.facadeUnsubs = []
    this.facade = null
  }

  /** A value is known: a new one, or the one from before once more. */
  private onValue(event: HmValueNews & Pick<ValueChangedEvent, 'device'>): void {
    if (event.device !== this.address) return
    this.onDeviceEvent(event)
    const awaited = this.lastLogged === 'not-read'
    const reachability = event.parameter.toUpperCase() === REACHABILITY_PARAM
    if (awaited || reachability || this.state?.saysUnknown(event) === true) this.readAgain()
  }

  /** A value is no longer known, or kept without anybody knowing whether it is still true. */
  private onUnread(event: ValueUnreadEvent): void {
    if (event.device !== this.address) return
    const news: HmValueNews = { channel: event.channel, parameter: event.parameter, value: null }
    this.onDeviceEvent(news)
    const reachability = event.parameter.toUpperCase() === REACHABILITY_PARAM
    if (reachability || this.state?.saysUnknown(news) === true) this.readAgain()
  }

  /** The library lists the device anew (it may have been missing when the CCU connected), or no more. */
  private onListed(address: string): void {
    if (address === this.address) this.readAgain()
  }

  /**
   * The library stored the news before it emits, so the device is read again. A push proves the
   * link even when the session last reported an error; one that arrives while the CCU is away waits
   * for the reconnect.
   */
  private readAgain(): void {
    const status = this.sessionStatus()
    if (status === 'connected' || status === 'error') this.owner.markOnline(true)
  }

  private sessionStatus(): string | null {
    return homematicFacades.getSession(this.integrationId)?.getInfo().status ?? null
  }

  private reading(): HmReachReading {
    const facade = homematicFacades.get(this.integrationId)
    if (facade === null) return 'not-read'
    const devices = facade.devices()
    // A library that lists nothing at all has not read the CCU yet.
    if (devices.length === 0) return 'not-read'
    const device = devices.find((candidate) => candidate.address === this.address)
    if (device === undefined) return 'not-listed'
    const link = this.interfaceLink(device)
    if (link === 'down') return 'interface-down'
    const reachability = readReachability(device)
    if (reachability === 'unreachable') return reachability
    const point = reachabilityPoint(device)
    if (point !== undefined && homematicFacades.isUnconfirmed(this.integrationId, point.id)) {
      return 'not-read'
    }
    return this.state?.stateUnread(device) === true ? 'not-read' : reachability
  }

  /** The interface of the device. One that names none cannot be placed: it follows the worst. */
  private interfaceLink(device: HmDevice): HmInterfaceLink {
    const interfaces = homematicFacades.getSession(this.integrationId)?.getInfo().interfaces ?? []
    const worst = worstLink(interfaces)
    if (worst === 'up') return 'up'
    const link = deviceLink(device, interfaces)
    if (link !== 'unidentified') return link
    if (!this.unidentifiedLogged) {
      this.unidentifiedLogged = true
      this.owner.ctx.logger.warn(
        'homematic device: its CCU interface is not known, it follows every interface',
        { tags: { deviceId: this.owner.id }, meta: { address: this.address } },
      )
    }
    return worst
  }

  private presume(): void {
    const { runtimeState } = this.owner
    const prior = runtimeState.getCapState<DeviceStatus>('device-status')
    if (prior?.online === true && prior.unknown === true) return
    const presumed: DeviceStatus = {
      online: true,
      lastChangedAt: prior?.online === true ? prior.lastChangedAt : Date.now(),
      unknown: true,
      ...(prior?.lastSeenAt !== undefined ? { lastSeenAt: prior.lastSeenAt } : {}),
    }
    runtimeState.setCapState('device-status', presumed)
  }

  private log(reading: HmReachReading, message: string): void {
    if (this.lastLogged === reading) return
    this.lastLogged = reading
    this.owner.ctx.logger.info(message, {
      tags: { deviceId: this.owner.id },
      meta: { address: this.address, reading },
    })
  }
}
