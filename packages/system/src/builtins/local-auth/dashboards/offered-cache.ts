/**
 * What each device offers, held for a while (planning#765): it costs a walk over the bindings of the
 * device and hardly ever changes, and every open page asks. It is a fact of the device, the same for
 * everybody, and says nothing of who may see it: whoever uses it asks that first, at every call.
 */
import type { OfferedFields } from '@dominevo/types'

/** As long as the hub holds it for the automatic widgets of a page. */
export const OFFERED_HELD_MS = 10_000
/** Nobody waits longer than this for one read. */
export const READ_TIMEOUT_MS = 10_000

/** `work`, refused when it takes longer than `ms`. */
export async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, refuse) => {
    timer = setTimeout(() => refuse(new Error(`no answer in ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

type ReadOffered = (deviceId: number) => Promise<OfferedFields>

interface Held {
  readonly until: number
  readonly fields: Promise<OfferedFields>
}

/** One that failed, or did not come in time, serves who already waits and is not kept. */
export class OfferedCache {
  private readonly held = new Map<number, Held>()

  get(deviceId: number, read: ReadOffered): Promise<OfferedFields> {
    const now = Date.now()
    for (const [id, { until }] of this.held) if (until <= now) this.held.delete(id)
    const known = this.held.get(deviceId)
    if (known !== undefined) return known.fields
    const fields = inTime(read(deviceId), READ_TIMEOUT_MS)
    const mine: Held = { until: now + OFFERED_HELD_MS, fields }
    this.held.set(deviceId, mine)
    fields.catch(() => {
      if (this.held.get(deviceId) === mine) this.held.delete(deviceId)
    })
    return fields
  }
}
