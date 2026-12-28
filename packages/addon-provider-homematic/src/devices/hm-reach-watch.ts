import type { DeviceStatus, IDeviceRuntimeState, IScopedLogger } from '@dominevo/types'
import type { Homematic, ValueChangedEvent } from 'nodehomematic'
import {
  type HmReachability,
  REACHABILITY_PARAM,
  readReachability,
} from '../homematic-diagnostics-mapping.js'
import { homematicFacades } from '../homematic-facade-resolver.js'

/** The device a {@link HmReachWatch} speaks for: a container, a folded one, or a child. */
export interface HmReachOwner {
  readonly id: number
  readonly ctx: { readonly logger: IScopedLogger }
  readonly runtimeState: Pick<IDeviceRuntimeState, 'getCapState'>
  markOnline(online: boolean): void
}

/** `not-listed`: the CCU is connected and does not know the device. */
type HmReachReading = HmReachability | 'not-listed'

/**
 * The ONE place that decides whether a Homematic device answers: the CCU is connected AND the CCU
 * can reach the device. The container, a folded device and every child own one, so they cannot
 * disagree (planning#1717).
 *
 * The owner passes every `markOnline(true)` through {@link verdict}, so the sweep of a CCU that
 * came back cannot revive a device out of reach. Only `device-status` is written: the last state a
 * device told, and its time, stay as they are.
 */
export class HmReachWatch {
  private facade: Homematic | null = null
  private valueUnsub: (() => void) | null = null
  private snapshotUnsub: (() => void) | null = null
  private lastLogged: HmReachReading | null = null

  constructor(
    private readonly owner: HmReachOwner,
    private readonly address: string,
    private readonly integrationId: string | undefined,
    /** Every value event of the device, for an owner that reads its other flags too. */
    private readonly onDeviceEvent: (event: ValueChangedEvent) => void = () => undefined,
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
   * nobody can say yet and the device was only presumed online, which then stays so.
   */
  verdict(): boolean | null {
    const reading = this.reading()
    if (reading === 'unreachable' || reading === 'not-listed') {
      this.log(reading, 'homematic device: offline, the CCU cannot reach it')
      return false
    }
    if (reading === 'not-read' && this.isPresumed()) {
      this.log(reading, 'homematic device: online not confirmed, reachability not read yet')
      return null
    }
    this.lastLogged = null
    return true
  }

  private refresh(): void {
    this.bind()
    if (this.sessionStatus() === 'connected') this.owner.markOnline(true)
  }

  /** Listen on the library of the session; a no-op while there is none, or on the same one. */
  bind(): void {
    const facade = homematicFacades.get(this.integrationId)
    if (facade === null || facade === this.facade) return
    this.unbind()
    this.facade = facade
    this.valueUnsub = facade.on('valueChanged', (event) => this.onValue(event))
  }

  private unbind(): void {
    this.valueUnsub?.()
    this.valueUnsub = null
    this.facade = null
  }

  /**
   * The library stored the value before it emits, so the device is read again. A push proves the
   * link even when the session last reported an error; one that arrives while the CCU is away waits
   * for the reconnect.
   */
  private onValue(event: ValueChangedEvent): void {
    if (event.device !== this.address) return
    this.onDeviceEvent(event)
    if (event.parameter.toUpperCase() !== REACHABILITY_PARAM) return
    const status = this.sessionStatus()
    if (status === 'connected' || status === 'error') this.owner.markOnline(true)
  }

  private sessionStatus(): string | null {
    return homematicFacades.getSession(this.integrationId)?.getInfo().status ?? null
  }

  private reading(): HmReachReading {
    const facade = homematicFacades.get(this.integrationId)
    if (facade === null) return 'not-read'
    const device = facade.devices().find((candidate) => candidate.address === this.address)
    return device === undefined ? 'not-listed' : readReachability(device)
  }

  private isPresumed(): boolean {
    const status = this.owner.runtimeState.getCapState<DeviceStatus>('device-status')
    return status?.online === true && status.unknown === true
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
