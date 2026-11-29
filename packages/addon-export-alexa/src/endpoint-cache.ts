/**
 * Per-device memory of the last built Alexa endpoints, so a Discover answers
 * from memory instead of rebuilding every endpoint (3-6 cross-process reads per
 * device) inside Alexa's ~8 s budget.
 *
 * Two readers, two rules:
 *  - the PUSH path (`buildFresh`) always builds from the registry — the sync
 *    engine compares what it builds against what it last pushed, so it can
 *    never be served a remembered answer. Every such build writes through.
 *  - the DISCOVER path (`forDiscovery`) serves the remembered answer. Past the
 *    freshness window it still answers from memory and revalidates in the
 *    background (one flight per device), so a dropped event or a missed
 *    invalidation costs one stale answer, never a permanent one (D8/D11). A
 *    cold device builds once, sharing the in-flight build between callers.
 *
 * An empty build and a failed build are never remembered: an empty answer is
 * what a momentarily unreadable registry looks like, and remembering it would
 * hide the device from Alexa for the whole window (D49).
 */
import type { IScopedLogger } from '@dominevo/types'
import type { AlexaEndpoint } from './endpoints/types.js'
import type { ExposedDeviceEntry } from './types.js'

/** How long a built device is served without a background revalidation. */
export const ENDPOINT_CACHE_TTL_MS = 5 * 60_000

export interface EndpointBuildCacheDeps {
  readonly build: (deviceId: number) => Promise<readonly AlexaEndpoint[]>
  readonly ttlMs: number
  readonly now: () => number
  readonly logger: IScopedLogger
}

interface CacheEntry {
  readonly at: number
  readonly endpoints: readonly AlexaEndpoint[]
}

export class EndpointBuildCache {
  private readonly entries = new Map<number, CacheEntry>()
  private readonly flights = new Map<number, Promise<readonly AlexaEndpoint[]>>()
  /** Bumped by `invalidate`: a build that started before it must not be stored. */
  private generation = 0

  constructor(private readonly deps: EndpointBuildCacheDeps) {}

  /** Build from the registry and remember the answer. The push path. */
  buildFresh(deviceId: number): Promise<readonly AlexaEndpoint[]> {
    const running = this.flights.get(deviceId)
    if (running !== undefined) return running
    const generation = this.generation
    const flight: Promise<readonly AlexaEndpoint[]> = this.deps
      .build(deviceId)
      .then((endpoints) => {
        if (endpoints.length > 0 && generation === this.generation) {
          this.entries.set(deviceId, { at: this.deps.now(), endpoints })
        }
        return endpoints
      })
      .finally(() => {
        if (this.flights.get(deviceId) === flight) this.flights.delete(deviceId)
      })
    this.flights.set(deviceId, flight)
    return flight
  }

  /** The Discover path: the remembered answer, a cold device built once. */
  async forDiscovery(deviceId: number): Promise<readonly AlexaEndpoint[]> {
    const entry = this.entries.get(deviceId)
    if (entry === undefined) return this.buildFresh(deviceId)
    if (this.deps.now() - entry.at >= this.deps.ttlMs && !this.flights.has(deviceId)) {
      this.buildFresh(deviceId).catch((err: unknown) => {
        this.deps.logger.warn('alexa discovery cache: background rebuild failed — keeping last', {
          tags: { deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
      })
    }
    return entry.endpoints
  }

  /** Forget only these devices; every other device stays warm. */
  invalidateDevices(deviceIds: readonly number[]): void {
    for (const id of deviceIds) {
      this.entries.delete(id)
      this.flights.delete(id)
    }
  }

  /** Forget everything (exposure, rename or shape switch changed). */
  invalidate(): void {
    this.generation += 1
    this.entries.clear()
    this.flights.clear()
  }

  /** Resolves when no build is in flight (tests, shutdown). */
  async settled(): Promise<void> {
    await Promise.allSettled([...this.flights.values()])
  }
}

/**
 * The device ids whose export entry was added, removed or changed (a rename or
 * a settings patch) between two exposure lists. Compared by value: the entry
 * is plain JSON.
 */
export function changedExportDeviceIds(
  before: readonly ExposedDeviceEntry[],
  after: readonly ExposedDeviceEntry[],
): number[] {
  const was = new Map(before.map((e) => [e.deviceId, JSON.stringify(e)]))
  const now = new Map(after.map((e) => [e.deviceId, JSON.stringify(e)]))
  const changed: number[] = []
  for (const [id, json] of now) if (was.get(id) !== json) changed.push(id)
  for (const id of was.keys()) if (!now.has(id)) changed.push(id)
  return changed
}
