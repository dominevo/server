import { randomUUID } from 'node:crypto'
import type { NetReachDoneResult, NetReachRefusal } from '@dominevo/types'

/** What a swap needs from a protocol; every call answers a refusal instead of throwing. */
export interface SwapPort {
  /**
   * An atomic replace-if-exists, where the protocol has one (`null` when it does not). `null` as
   * an answer is success; a refusal sends the swap to the aside dance below.
   */
  readonly atomic: ((from: string, to: string) => Promise<NetReachRefusal | null>) | null
  /** A plain rename that never replaces. */
  readonly rename: (from: string, to: string) => Promise<NetReachRefusal | null>
  /** `true` when something exists at `path`; a refusal when the server could not say. */
  readonly exists: (path: string) => Promise<boolean | NetReachRefusal>
  readonly unlink: (path: string) => Promise<NetReachRefusal | null>
}

/** How a swap ended, and whether the original is gone and both copies were kept. */
export interface SwapOutcome {
  readonly result: NetReachDoneResult
  /** True when the original is gone and could not be put back: `from` must be left where it is. */
  readonly bothCopiesKept: boolean
  /** The `.bak-<id>` that could not be removed after a successful swap: harmless, but named. */
  readonly leftover?: string
}

const refusalDetail = (refusal: NetReachRefusal): string =>
  refusal.reason === 'host-key-changed' ? 'host key changed' : refusal.detail

/**
 * Swap `from` over `to`: an atomic replace where the protocol has one. Otherwise the original
 * is MOVED aside (`<name>.bak-<id>`), `from` takes its place, and the aside copy is dropped; if
 * the second step fails the original is put back, so a failed commit never loses both copies.
 */
export async function swapOver(port: SwapPort, from: string, to: string): Promise<SwapOutcome> {
  if (port.atomic !== null) {
    const atomic = await port.atomic(from, to)
    if (atomic === null) return { result: { kind: 'done' }, bothCopiesKept: false }
  }
  const existing = await port.exists(to)
  if (existing !== true && existing !== false) return { result: existing, bothCopiesKept: false }
  if (existing === false) {
    const plain = await port.rename(from, to)
    return { result: plain ?? { kind: 'done' }, bothCopiesKept: false }
  }
  const aside = `${to}.bak-${randomUUID().slice(0, 8)}`
  const moved = await port.rename(to, aside)
  if (moved !== null) return { result: moved, bothCopiesKept: false }
  const swapped = await port.rename(from, to)
  if (swapped === null) {
    const dropped = await port.unlink(aside)
    return {
      result: { kind: 'done' },
      bothCopiesKept: false,
      ...(dropped === null ? {} : { leftover: aside }),
    }
  }
  const restored = await port.rename(aside, to)
  if (restored === null) return { result: swapped, bothCopiesKept: false }
  return {
    result: {
      kind: 'refused',
      reason: 'failed',
      detail: `${refusalDetail(swapped)}; the original is at ${aside} and the new copy at ${from}`,
    },
    bothCopiesKept: true,
  }
}
