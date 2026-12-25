/**
 * WHICH network the HomeKit accessories are announced on (D1243).
 *
 * Two answers and nothing else decides: the interface the operator typed, or,
 * for a blank field, the interface that carries the hub's `internal` address,
 * read from `local-network` and never ranked here. A responder with no
 * interface answers mDNS on every network of the host, and a gateway that
 * repeats mDNS between two of them turns each announcement into a loop.
 *
 * The automatic choice narrows only when it is CERTAIN: the address is on an
 * interface `local-network` classifies as wired or wireless LAN, and no other
 * interface is left unclassified (a bridge or a bond may be the real LAN). An
 * accessory announced on the wrong network is one the home hub no longer finds,
 * so every doubt means every network, with the reason in the log.
 *
 * The answer is an interface NAME, not an address: hap-nodejs hands `bind` to
 * its mDNS responder (it never restricts the TCP server, which listens on the
 * unspecified address either way), and the responder re-reads a named
 * interface every 15 s, so an address that changes is re-announced with no
 * republish. An address is resolved once, is announced no more after it
 * changes, and throws when no interface carries it.
 */
import { isIP } from 'node:net'
import type { networkInterfaces } from 'node:os'
import {
  errMsg,
  type IScopedLogger,
  type LocalInterface,
  hubAddressHostname,
} from '@dominevo/types'

type HostInterfaces = ReturnType<typeof networkInterfaces>

/** How long a start waits for the internal address before it announces everywhere. */
export const NETWORK_HOLD_MAX_MS = 60_000
/** How long one read of the address may take. */
export const NETWORK_READ_TIMEOUT_MS = 5_000
/** While nothing is published. */
export const NETWORK_HELD_RECHECK_MS = 5_000
/** While something is wrong, or a move waits for its second read; the first retry of a failed publish. */
export const NETWORK_UNSETTLED_RECHECK_MS = 15_000
/** While HomeKit is announced everywhere because no interface could be named. */
export const NETWORK_FALLBACK_RECHECK_MS = 60_000
/** While all is well: a role flag moves with no event, and an event may be lost. The longest retry wait. */
export const NETWORK_SETTLED_RECHECK_MS = 5 * 60_000

/** Entries that name every network on purpose. */
const EVERY_NETWORK_ENTRIES: readonly string[] = ['::', '0.0.0.0']

/** Mesh interfaces the classification does not know; it reads them as `other`. */
const MESH_INTERFACE_NAME = /^(tailscale|zt)/i

export type AnnounceNetwork =
  /** The operator's own entry, passed to HAP as typed. */
  | { readonly kind: 'chosen'; readonly bind: string }
  /** The interface that carries the hub's internal address. */
  | { readonly kind: 'automatic'; readonly bind: string; readonly address: string }
  /** No interface could be named with certainty: every network, and why. */
  | {
      readonly kind: 'every'
      readonly bind: undefined
      readonly reason: string
      /** `false` when it is the end of a wait for a read that never answered. */
      readonly answered: boolean
    }

/** What `local-network` says about this hub. */
export interface HubNetworks {
  /** `getAddresses().roles.internal.resolved`. */
  readonly internal: string | null
  /** `list().interfaces`. */
  readonly interfaces: readonly LocalInterface[]
}

/** One reading of the internal address against the interfaces of the hub. */
type InternalReading =
  | { readonly kind: 'interface'; readonly bind: string; readonly address: string }
  /** Answered: there is no internal address, or no interface carries it. */
  | { readonly kind: 'none'; readonly reason: string }
  /** Answered, and the interface that carries it may not be the LAN. */
  | { readonly kind: 'uncertain'; readonly reason: string }
  /** Not known now: it says nothing about the network, so it changes nothing. */
  | { readonly kind: 'unknown'; readonly reason: string }

/** A publish that failed, and when it is tried again. */
interface PublishFailure {
  readonly attempts: number
  readonly retryAt: number
  /** `null` when only some bridges are concerned: each of those says so itself. */
  readonly text: string | null
}

/** `publishOn` did its work and something is still not published; the owner knows what, per bridge. */
export class PartlyUnpublishedError extends Error {}

export interface AnnounceNetworkDeps {
  /** The `interfaceName` setting; blank = automatic. */
  readonly configured: string
  readonly readNetworks: () => Promise<HubNetworks>
  /** The interfaces of this host as the OS lists them now. */
  readonly interfaces: () => HostInterfaces
  readonly logger: IScopedLogger
  /**
   * (Re)publish on the given network what is not on it yet. Called on the first answer, on a move,
   * and again after a rejection: it rejects while anything is left unpublished.
   */
  readonly publishOn: (network: AnnounceNetwork) => Promise<void>
}

export class AnnounceNetworkWatch {
  /** The network last published on, or being tried; `failure` says whether it is not there yet. */
  private target: AnnounceNetwork | null = null
  /** The network everything was last published on. */
  private settled: AnnounceNetwork | null = null
  private failure: PublishFailure | null = null
  /** Why nothing is published, or that the chosen interface is gone. */
  private notice: string | null = null
  /** The network a first read named; a second read must agree before anything moves (D49). */
  private candidate: { readonly network: AnnounceNetwork; readonly since: number } | null = null
  private heldSince: number | null = null
  private timer: NodeJS.Timeout | null = null
  private chain: Promise<void> = Promise.resolve()
  private stopped = false
  private publishing = false
  /** What the owner last said is not published (`noteUnpublished`). */
  private unpublished: readonly string[] = []

  constructor(private readonly deps: AnnounceNetworkDeps) {}

  /** What the operator has to know about every bridge at once, or `null`. */
  get problem(): string | null {
    return this.notice ?? this.failure?.text ?? null
  }

  /** Why HomeKit is on every network although nobody asked for it, or `null`. */
  get everyNetworkReason(): string | null {
    return this.target?.kind === 'every' ? this.target.reason : null
  }

  /**
   * What is not published as of now, by any stable key. Something that failed after the start is
   * tried again like something that failed in it: through the one timer and the one chain of this
   * watch, so two attempts never overlap. An empty list ends the retries.
   */
  noteUnpublished(keys: readonly string[]): void {
    const isNew = keys.some((key) => !this.unpublished.includes(key))
    this.unpublished = keys
    // A publish in progress decides at its end; before the first one there is nothing to retry on.
    if (this.stopped || this.publishing || this.target === null) return
    if (keys.length === 0) {
      if (this.failure === null || this.failure.text !== null) return
      // A network that was never reached in full still owes its publish, and the log line of it.
      if (this.settled === null || this.settled.bind !== this.target.bind) return
      this.failure = null
    } else if (this.failure === null) {
      this.failure = firstFailure()
    } else if (isNew) {
      const retryAt = Math.min(this.failure.retryAt, Date.now() + NETWORK_UNSETTLED_RECHECK_MS)
      this.failure = { ...this.failure, retryAt }
    } else {
      return
    }
    this.schedule()
  }

  /** Read now. Serialised; never rejects. */
  check(): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (this.stopped) return
      try {
        await this.checkOnce()
      } catch (err) {
        this.deps.logger.error('export-hap: the HomeKit network check failed', {
          meta: { error: errMsg(err) },
        })
      }
      this.schedule()
    })
    return this.chain
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    if (this.stopped) return
    this.timer = setTimeout(() => void this.check(), this.recheckMs())
    this.timer.unref()
  }

  private recheckMs(): number {
    const base = this.baseRecheckMs()
    if (this.failure === null) return base
    return Math.min(base, Math.max(1, this.failure.retryAt - Date.now()))
  }

  private baseRecheckMs(): number {
    if (this.notice !== null && this.deps.configured !== '') return NETWORK_UNSETTLED_RECHECK_MS
    if (this.target === null) return NETWORK_HELD_RECHECK_MS
    if (this.candidate !== null) return NETWORK_UNSETTLED_RECHECK_MS
    if (this.target.kind === 'every') return NETWORK_FALLBACK_RECHECK_MS
    return NETWORK_SETTLED_RECHECK_MS
  }

  private async checkOnce(): Promise<void> {
    if (this.deps.configured !== '') return this.checkChosen(this.deps.configured)
    const reading = await this.readInternal()
    if (this.stopped) return
    if (this.target === null) return this.firstAutomatic(reading)
    return this.laterAutomatic(this.target, reading)
  }

  /** The operator's entry always wins: when it is not there, nothing takes its place. */
  private async checkChosen(entry: string): Promise<void> {
    if (!this.isOnHost(entry)) {
      if (this.notice === null) {
        this.notice = `The network interface "${entry}" chosen for HomeKit is not on this hub. HomeKit accessories are not announced until it is back; choose another interface, or leave the field blank for the hub's internal network.`
        this.deps.logger.error('export-hap: the chosen network interface is not on this hub', {
          meta: { interfaceName: entry, present: Object.keys(this.deps.interfaces()) },
        })
      }
      return
    }
    if (this.notice !== null) {
      this.notice = null
      this.deps.logger.info('export-hap: the chosen network interface is on this hub again', {
        meta: { interfaceName: entry },
      })
    }
    // Once published, the responder itself follows an interface that goes and comes back.
    if (this.target === null) return this.publish({ kind: 'chosen', bind: entry })
    return this.retryWhenDue(this.target)
  }

  private isOnHost(entry: string): boolean {
    if (EVERY_NETWORK_ENTRIES.includes(entry)) return true
    const interfaces = this.deps.interfaces()
    return isIP(entry) === 0
      ? interfaces[entry] !== undefined
      : interfaceCarrying(interfaces, entry) !== null
  }

  private async firstAutomatic(reading: InternalReading): Promise<void> {
    if (reading.kind !== 'unknown') return this.publish(networkOf(reading))
    if (this.heldSince === null) {
      this.heldSince = Date.now()
      this.notice = `HomeKit is not announced yet: ${reading.reason}.`
      this.deps.logger.warn('export-hap: HomeKit waits for the internal network of the hub', {
        meta: { reason: reading.reason, maxWaitMs: NETWORK_HOLD_MAX_MS },
      })
      return
    }
    if (Date.now() - this.heldSince < NETWORK_HOLD_MAX_MS) return
    return this.publish(networkOf(reading))
  }

  private async laterAutomatic(now: AnnounceNetwork, reading: InternalReading): Promise<void> {
    if (reading.kind === 'unknown') return this.retryWhenDue(now)
    const next = this.moveFor(now, reading)
    if (next === null) {
      this.candidate = null
      return this.retryWhenDue(now)
    }
    if (next.bind === now.bind) {
      // Every network still, and now it is known why.
      this.candidate = null
      this.target = next
      return this.retryWhenDue(next)
    }
    const seen = this.candidate
    if (seen === null || seen.network.bind !== next.bind) {
      this.candidate = { network: next, since: Date.now() }
      return this.retryWhenDue(now)
    }
    if (Date.now() - seen.since < NETWORK_UNSETTLED_RECHECK_MS) return
    await this.publish(next)
  }

  /** What the reading asks for, or `null` to stay as it is. */
  private moveFor(
    now: AnnounceNetwork,
    reading: Exclude<InternalReading, { kind: 'unknown' }>,
  ): AnnounceNetwork | null {
    if (reading.kind === 'interface' && reading.bind === now.bind) return null
    // An address that went away names nothing: the interface in use stays while it exists.
    if (reading.kind === 'none' && now.bind !== undefined && this.isOnHost(now.bind)) return null
    return networkOf(reading)
  }

  private async retryWhenDue(network: AnnounceNetwork): Promise<void> {
    if (this.failure === null || Date.now() < this.failure.retryAt) return
    await this.publish(network)
  }

  /** The network is taken as reached, and said so, only once everything is published on it. */
  private async publish(network: AnnounceNetwork): Promise<void> {
    const attempts =
      this.failure !== null && this.target?.bind === network.bind ? this.failure.attempts + 1 : 1
    this.target = network
    this.candidate = null
    this.heldSince = null
    this.notice = null
    this.publishing = true
    try {
      await this.deps.publishOn(network)
    } catch (err) {
      const retryMs = Math.min(
        NETWORK_UNSETTLED_RECHECK_MS * 2 ** (attempts - 1),
        NETWORK_SETTLED_RECHECK_MS,
      )
      const where = network.bind === undefined ? 'every network' : `"${network.bind}"`
      this.failure = {
        attempts,
        retryAt: Date.now() + retryMs,
        text:
          err instanceof PartlyUnpublishedError
            ? null
            : `HomeKit could not be announced on ${where}: ${errMsg(err)}. It is tried again.`,
      }
      this.deps.logger.error('export-hap: publishing on the HomeKit network failed', {
        meta: { network: where, attempts, retryMs, error: errMsg(err) },
      })
      return
    } finally {
      this.publishing = false
    }
    // Something else may have failed while this publish was busy with the rest.
    this.failure = this.unpublished.length > 0 ? firstFailure() : null
    this.logAnnounced(network, this.settled)
    this.settled = network
  }

  private logAnnounced(network: AnnounceNetwork, from: AnnounceNetwork | null): void {
    const moved =
      from === null || from.bind === network.bind ? {} : { movedFrom: from.bind ?? 'every network' }
    if (network.kind === 'every') {
      const extras = { meta: { reason: network.reason, ...moved } }
      if (network.answered) {
        this.deps.logger.info(
          'export-hap: HomeKit is announced on every network of this hub (no certain one)',
          extras,
        )
      } else {
        this.deps.logger.warn(
          'export-hap: HomeKit is announced on EVERY network of this hub (automatic failed)',
          extras,
        )
      }
      return
    }
    if (network.kind === 'chosen') {
      this.deps.logger.info('export-hap: HomeKit is announced on one network (chosen)', {
        meta: { interfaceName: network.bind, why: 'set in the HomeKit export settings' },
      })
      return
    }
    this.deps.logger.info('export-hap: HomeKit is announced on one network (automatic)', {
      meta: {
        interfaceName: network.bind,
        address: network.address,
        why: "it carries the hub's internal address",
        ...moved,
      },
    })
  }

  private async readInternal(): Promise<InternalReading> {
    let networks: HubNetworks
    try {
      networks = await withTimeout(this.deps.readNetworks(), NETWORK_READ_TIMEOUT_MS)
    } catch (err) {
      return { kind: 'unknown', reason: `the hub's internal address is unreadable: ${errMsg(err)}` }
    }
    return readingOf(networks)
  }
}

function firstFailure(): PublishFailure {
  return { attempts: 1, retryAt: Date.now() + NETWORK_UNSETTLED_RECHECK_MS, text: null }
}

/** The network an answered reading, or a wait that ended, asks for. */
function networkOf(reading: InternalReading): AnnounceNetwork {
  return reading.kind === 'interface'
    ? { kind: 'automatic', bind: reading.bind, address: reading.address }
    : {
        kind: 'every',
        bind: undefined,
        reason: reading.reason,
        answered: reading.kind !== 'unknown',
      }
}

function readingOf({ internal, interfaces }: HubNetworks): InternalReading {
  const host = hubAddressHostname(internal)
  if (host === null) return { kind: 'none', reason: 'the hub has no internal address' }
  const address = host.replace(/^\[|\]$/g, '')
  const carrier = interfaces.find((i) => i.address === address)
  if (carrier === undefined) {
    return {
      kind: 'none',
      reason: `no network interface of this hub carries its internal address ${address}`,
    }
  }
  if (!isLan(carrier)) {
    return {
      kind: 'uncertain',
      reason: `the hub's internal address is on "${carrier.name}", which is not recognised as a wired or wireless network`,
    }
  }
  const unclassified = interfaces.find((i) => i.name !== carrier.name && isUnclassified(i))
  if (unclassified !== undefined) {
    return {
      kind: 'uncertain',
      reason: `the hub also has "${unclassified.name}", which may be its main network`,
    }
  }
  return { kind: 'interface', bind: carrier.name, address }
}

function isLan(i: LocalInterface): boolean {
  return i.kind === 'lan' || i.kind === 'wifi'
}

/** Neither LAN, container, mesh nor loopback: a bridge, a bond, or a name nobody knows. */
function isUnclassified(i: LocalInterface): boolean {
  return i.kind === 'other' && !i.internal && !MESH_INTERFACE_NAME.test(i.name)
}

function interfaceCarrying(interfaces: HostInterfaces, address: string): string | null {
  for (const [name, infos] of Object.entries(interfaces)) {
    if (infos?.some((info) => info.address === address) === true) return name
  }
  return null
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
    timer.unref()
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}
