/**
 * WHICH network the HomeKit accessories are announced on (D1243).
 *
 * Two answers and nothing else decides: the interface the operator typed, or,
 * for a blank field, the interface that carries the hub's `internal` address,
 * read from `local-network` and never ranked here. A responder with no
 * interface answers mDNS on every network of the host, and a gateway that
 * repeats mDNS between two of them turns each announcement into a loop.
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
import { errMsg, type IScopedLogger, hubAddressHostname } from '@dominevo/types'

type HostInterfaces = ReturnType<typeof networkInterfaces>

/** How long a start waits for the internal address before it announces everywhere. */
export const NETWORK_HOLD_MAX_MS = 60_000
/** How long one read of the address may take. */
export const NETWORK_READ_TIMEOUT_MS = 5_000
/** While nothing is published. */
export const NETWORK_HELD_RECHECK_MS = 5_000
/** While something is wrong, or a move waits for its second read. */
export const NETWORK_UNSETTLED_RECHECK_MS = 15_000
/** While HomeKit is announced everywhere because no interface could be named. */
export const NETWORK_FALLBACK_RECHECK_MS = 60_000
/** While all is well: a role flag moves with no event, and an event may be lost. */
export const NETWORK_SETTLED_RECHECK_MS = 5 * 60_000

/** Entries that name every network on purpose. */
const EVERY_NETWORK_ENTRIES: readonly string[] = ['::', '0.0.0.0']

export type AnnounceNetwork =
  /** The operator's own entry, passed to HAP as typed. */
  | { readonly kind: 'chosen'; readonly bind: string }
  /** The interface that carries the hub's internal address. */
  | { readonly kind: 'automatic'; readonly bind: string; readonly address: string }
  /** No interface could be named: every network, and why. */
  | { readonly kind: 'every'; readonly bind: undefined; readonly reason: string }

/** One reading of the internal address against the interfaces of this host. */
type InternalReading =
  | { readonly kind: 'interface'; readonly bind: string; readonly address: string }
  /** Answered, and no interface of this host carries the address. */
  | { readonly kind: 'elsewhere'; readonly reason: string }
  /** Not known now: it says nothing about the network, so it changes nothing. */
  | { readonly kind: 'unknown'; readonly reason: string }

export interface AnnounceNetworkDeps {
  /** The `interfaceName` setting; blank = automatic. */
  readonly configured: string
  /** `local-network.getAddresses().roles.internal.resolved`. */
  readonly readInternal: () => Promise<string | null>
  readonly interfaces: () => HostInterfaces
  readonly logger: IScopedLogger
  /** (Re)publish everything on the given network. Called on the first answer and on a move only. */
  readonly publishOn: (network: AnnounceNetwork) => Promise<void>
}

export class AnnounceNetworkWatch {
  private network: AnnounceNetwork | null = null
  private problemText: string | null = null
  /** The network a first read named; a second read must agree before anything moves (D49). */
  private candidate: { readonly network: AnnounceNetwork; readonly since: number } | null = null
  private heldSince: number | null = null
  private timer: NodeJS.Timeout | null = null
  private chain: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(private readonly deps: AnnounceNetworkDeps) {}

  /** The network in use; `null` while nothing may be published. */
  get current(): AnnounceNetwork | null {
    return this.network
  }

  /** What the operator has to know, or `null`. */
  get problem(): string | null {
    return this.problemText
  }

  /** Read now. Serialised; never rejects. */
  check(): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (this.stopped) return
      try {
        await this.checkOnce()
      } catch (err) {
        this.deps.logger.error('export-hap: publishing on the HomeKit network failed', {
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
    if (this.problemText !== null && this.deps.configured !== '')
      return NETWORK_UNSETTLED_RECHECK_MS
    if (this.network === null) return NETWORK_HELD_RECHECK_MS
    if (this.candidate !== null) return NETWORK_UNSETTLED_RECHECK_MS
    if (this.network.kind === 'every') return NETWORK_FALLBACK_RECHECK_MS
    return NETWORK_SETTLED_RECHECK_MS
  }

  private async checkOnce(): Promise<void> {
    if (this.deps.configured !== '') return this.checkChosen(this.deps.configured)
    const reading = await this.readInternal()
    if (this.stopped) return
    if (this.network === null) return this.firstAutomatic(reading)
    return this.laterAutomatic(this.network, reading)
  }

  /** The operator's entry always wins: when it is not there, nothing takes its place. */
  private async checkChosen(entry: string): Promise<void> {
    if (!this.isOnHost(entry)) {
      if (this.problemText === null) {
        this.problemText = `The network interface "${entry}" chosen for HomeKit is not on this hub. HomeKit accessories are not announced until it is back; choose another interface, or leave the field blank for the hub's internal network.`
        this.deps.logger.error('export-hap: the chosen network interface is not on this hub', {
          meta: { interfaceName: entry, present: Object.keys(this.deps.interfaces()) },
        })
      }
      return
    }
    if (this.problemText !== null) {
      this.problemText = null
      this.deps.logger.info('export-hap: the chosen network interface is on this hub again', {
        meta: { interfaceName: entry },
      })
    }
    // Once published, the responder itself follows an interface that goes and comes back.
    if (this.network === null) await this.adopt({ kind: 'chosen', bind: entry })
  }

  private isOnHost(entry: string): boolean {
    if (EVERY_NETWORK_ENTRIES.includes(entry)) return true
    const interfaces = this.deps.interfaces()
    return isIP(entry) === 0
      ? interfaces[entry] !== undefined
      : interfaceCarrying(interfaces, entry) !== null
  }

  private async firstAutomatic(reading: InternalReading): Promise<void> {
    if (reading.kind === 'interface') {
      return this.adopt({ kind: 'automatic', bind: reading.bind, address: reading.address })
    }
    if (reading.kind === 'unknown') {
      const heldSince = this.heldSince
      if (heldSince === null) {
        this.heldSince = Date.now()
        this.problemText = `HomeKit is not announced yet: ${reading.reason}.`
        this.deps.logger.warn('export-hap: HomeKit waits for the internal network of the hub', {
          meta: { reason: reading.reason, maxWaitMs: NETWORK_HOLD_MAX_MS },
        })
        return
      }
      if (Date.now() - heldSince < NETWORK_HOLD_MAX_MS) return
    }
    return this.adopt({ kind: 'every', bind: undefined, reason: reading.reason })
  }

  private async laterAutomatic(now: AnnounceNetwork, reading: InternalReading): Promise<void> {
    if (reading.kind === 'unknown') return
    const next = this.moveFor(now, reading)
    if (next === null) {
      this.candidate = null
      return
    }
    const seen = this.candidate
    if (seen === null || seen.network.bind !== next.bind) {
      this.candidate = { network: next, since: Date.now() }
      return
    }
    if (Date.now() - seen.since < NETWORK_UNSETTLED_RECHECK_MS) return
    await this.adopt(next)
  }

  /** The network to move to, or `null` to stay. */
  private moveFor(
    now: AnnounceNetwork,
    reading: Exclude<InternalReading, { kind: 'unknown' }>,
  ): AnnounceNetwork | null {
    if (reading.kind === 'interface') {
      return reading.bind === now.bind
        ? null
        : { kind: 'automatic', bind: reading.bind, address: reading.address }
    }
    // The address is not on this host. The interface in use stays while it exists.
    if (now.bind === undefined || this.isOnHost(now.bind)) return null
    return { kind: 'every', bind: undefined, reason: reading.reason }
  }

  private async adopt(network: AnnounceNetwork): Promise<void> {
    const from = this.network
    this.network = network
    this.candidate = null
    this.heldSince = null
    this.problemText = null
    this.logAdopted(network, from)
    await this.deps.publishOn(network)
  }

  private logAdopted(network: AnnounceNetwork, from: AnnounceNetwork | null): void {
    const moved = from === null ? {} : { movedFrom: from.bind ?? 'every network' }
    if (network.kind === 'every') {
      this.deps.logger.warn(
        'export-hap: HomeKit is announced on EVERY network of this hub (automatic failed)',
        { meta: { reason: network.reason, ...moved } },
      )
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
    let resolved: string | null
    try {
      resolved = await withTimeout(this.deps.readInternal(), NETWORK_READ_TIMEOUT_MS)
    } catch (err) {
      return { kind: 'unknown', reason: `the hub's internal address is unreadable: ${errMsg(err)}` }
    }
    const host = hubAddressHostname(resolved)
    if (host === null) return { kind: 'unknown', reason: 'the hub has no internal address' }
    const address = host.replace(/^\[|\]$/g, '')
    const bind = interfaceCarrying(this.deps.interfaces(), address)
    if (bind !== null) return { kind: 'interface', bind, address }
    return {
      kind: 'elsewhere',
      reason: `no network interface of this hub carries its internal address ${address}; set the network interface of the HomeKit export by hand`,
    }
  }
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
