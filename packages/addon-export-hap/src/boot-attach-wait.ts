/**
 * An exposed device that has nothing to build from when the addon starts is not a failure: its
 * capabilities are bound a moment later and the reconcile attaches it then. This keeps the
 * devices that wait, so the outcome is still said: one warning for each that is not attached
 * when the grace period ends, with the reason it could not be built, and one line when a
 * device that was warned about is attached after all.
 */

/** How long a device may wait for its capabilities after a start before it is a warning. */
export const BOOT_ATTACH_GRACE_MS = 120_000

export interface BootAttachWaitPorts {
  /** Whether the device is still exposed on a running bridge: a removed one is not waited for. */
  readonly wanted: (instanceId: string, deviceId: number) => boolean
  readonly warn: (deviceId: number, message: string, meta: BootAttachWaitMeta) => void
  readonly info: (deviceId: number, message: string, meta: BootAttachWaitMeta) => void
  readonly now?: () => number
  readonly graceMs?: number
}

export interface BootAttachWaitMeta {
  readonly instanceId: string
  readonly reason: string
  readonly waitedMs: number
}

interface Waiting {
  readonly instanceId: string
  readonly deviceId: number
  reason: string
  readonly sinceMs: number
  warned: boolean
}

export class BootAttachWait {
  readonly #waiting = new Map<string, Waiting>()
  readonly #now: () => number
  readonly #graceMs: number
  #timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly ports: BootAttachWaitPorts) {
    this.#now = ports.now ?? Date.now
    this.#graceMs = ports.graceMs ?? BOOT_ATTACH_GRACE_MS
  }

  /** The device could not be built at the start, for `reason`; it is expected to attach later. */
  defer(instanceId: string, deviceId: number, reason: string): void {
    const key = keyOf(instanceId, deviceId)
    const waiting = this.#waiting.get(key)
    // The wait is one, from its first reason on; what is said is the latest reason.
    if (waiting === undefined) {
      this.#waiting.set(key, { instanceId, deviceId, reason, sinceMs: this.#now(), warned: false })
    } else waiting.reason = reason
    this.#arm()
  }

  /** The device is attached. Says so when it had been warned about. */
  attached(instanceId: string, deviceId: number): void {
    const key = keyOf(instanceId, deviceId)
    const waiting = this.#waiting.get(key)
    if (waiting === undefined) return
    this.#waiting.delete(key)
    if (!waiting.warned) return
    this.ports.info(deviceId, 'export-hap: attached after all — its capabilities arrived late', {
      instanceId,
      reason: waiting.reason,
      waitedMs: this.#now() - waiting.sinceMs,
    })
  }

  dispose(): void {
    if (this.#timer !== null) clearTimeout(this.#timer)
    this.#timer = null
    this.#waiting.clear()
  }

  #arm(): void {
    if (this.#timer !== null) return
    const due = [...this.#waiting.values()]
      .filter((w) => !w.warned)
      .map((w) => w.sinceMs + this.#graceMs)
    // Nothing left to warn about, but devices still wait: look again later, so that one which is
    // no longer exposed is forgotten and a later attach of it is not called late.
    if (this.#waiting.size === 0) return
    const next = due.length === 0 ? this.#now() + this.#graceMs : Math.min(...due)
    this.#timer = setTimeout(() => this.#check(), Math.max(0, next - this.#now()))
    this.#timer.unref?.()
  }

  #check(): void {
    this.#timer = null
    const at = this.#now()
    for (const [key, waiting] of this.#waiting) {
      if (!this.ports.wanted(waiting.instanceId, waiting.deviceId)) {
        this.#waiting.delete(key)
        continue
      }
      if (waiting.warned || at - waiting.sinceMs < this.#graceMs) continue
      waiting.warned = true
      this.ports.warn(
        waiting.deviceId,
        'export-hap: still not attached since the start — nothing to build it from',
        { instanceId: waiting.instanceId, reason: waiting.reason, waitedMs: at - waiting.sinceMs },
      )
    }
    this.#arm()
  }
}

function keyOf(instanceId: string, deviceId: number): string {
  return `${instanceId}:${deviceId}`
}
