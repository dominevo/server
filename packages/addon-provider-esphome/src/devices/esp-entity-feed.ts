import type { DeviceContext } from '@dominevo/types'
import { boardNotConnected, espLinkHub } from '../esphome-link-hub.js'
import type { EspCommand, EspLink, EspState } from '../esphome-link.js'
import { registerEspStateRefresh } from '../esphome-state-refresh.js'

/** `seed` = a replay of the last known state, whose change time is unknown. */
export type EspStateOrigin = 'live' | 'seed'

/** The device a feed serves: an accessory child, or the board that became one of its entities. */
export interface EspFeedTarget {
  readonly ctx: Pick<DeviceContext, 'logger' | 'registerNativeCap'>
  readonly deviceId: number
  readonly brokerId: string
  /** Entity ids whose state this device decodes. */
  readonly ownedEntityIds: () => readonly string[]
  /** Decode one state of an owned entity into the cap slice. */
  readonly applyState: (state: EspState, origin: EspStateOrigin) => void
  readonly markOnline: () => void
}

/**
 * One device's line to its board: resolves the link through the hub, replays the last known state
 * when the link (re)appears, routes live state of the entities the device owns, and sends commands.
 *
 * Going offline changes nothing here on purpose: the device keeps its last reading and the addon
 * flips `online`, so an unreachable board never reads as 0.
 */
export class EspEntityFeed {
  private unsubscribeHub: (() => void) | null = null
  private readonly unownedLogged = new Set<string>()

  constructor(private readonly target: EspFeedTarget) {}

  /** Subscribe to the board. Call once, when the caps are registered. */
  attach(): void {
    const { brokerId, ctx } = this.target
    this.unsubscribeHub = espLinkHub.subscribe(brokerId, (event) => {
      if (event.kind === 'state') this.route(event.state, 'live')
      else if (event.kind === 'connected') this.onBoardConnected(event.link)
    })
    const link = espLinkHub.link(brokerId)
    if (link !== null) this.onBoardConnected(link)
    registerEspStateRefresh({ ctx, brokerId, replayLink: () => this.replay(this.requireLink()) })
  }

  detach(): void {
    this.unsubscribeHub?.()
    this.unsubscribeHub = null
  }

  /** Send a command to the board; a board that is not reachable refuses by name. */
  send(command: EspCommand): void {
    const { brokerId, ctx, deviceId } = this.target
    espLinkHub.command(brokerId, command, { deviceId, logger: ctx.logger })
  }

  private requireLink(): EspLink {
    const link = espLinkHub.link(this.target.brokerId)
    if (link === null) throw boardNotConnected(this.target.brokerId)
    return link
  }

  /**
   * The board is connected: the device is online, then its states are replayed.
   * A device restored AFTER its board connected missed the board-wide online
   * flip, so it tells itself here.
   */
  private onBoardConnected(link: EspLink): void {
    this.target.markOnline()
    this.replay(link)
  }

  private replay(link: EspLink): void {
    for (const state of link.snapshot()) this.route(state, 'seed')
  }

  private route(state: EspState, origin: EspStateOrigin): void {
    if (!this.target.ownedEntityIds().includes(state.id)) {
      // A board streams every entity to every device of it; an unowned id is normal,
      // so it is noted once per id (the first one proves the id shapes agree).
      if (!this.unownedLogged.has(state.id)) {
        this.unownedLogged.add(state.id)
        this.target.ctx.logger.debug('esphome: state for an entity this device does not own', {
          tags: { deviceId: this.target.deviceId },
          meta: { entityId: state.id, owned: this.target.ownedEntityIds() },
        })
      }
      return
    }
    this.target.applyState(state, origin)
  }
}

/** A change stamp: now when the value changed, otherwise the previous stamp. */
export function stampOnChange(previous: number, changed: boolean, now: number): number {
  return changed ? now : previous
}
