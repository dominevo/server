/**
 * Who calls `device-manager`, which method, how often — per window.
 *
 * The settings door census (`settings-query-census.ts`) charges every row of
 * `device-manager:devices` and `addon-device-settings` to `device-manager`,
 * because that is who asked the store. It cannot say which CALLER made
 * device-manager ask, and the callers cannot be ranked by reading the code:
 * there are some fifty `getDevice` call sites driven by events, and their rate
 * is a property of the running fleet.
 *
 * `device-manager` is a caller-stamped capability (`caller-stamp.ts`): a call
 * from a forked or in-process addon carries `callerAddonId`. A call that
 * carries none came through the hub's own tRPC surface (admin UI, viewer, MCP)
 * and is reported as {@link DEVICE_MANAGER_CALL_UNSTAMPED}.
 *
 * It counts and names; it never records a value. A key is built from a method
 * name, a caller id and — for `listAll` — the shape of the question
 * (`slim|full`, `fleet|ids|addon`), never a device id or an argument.
 *
 * ## Bounded
 *
 * The caller id is supplied by the caller, so the map is capped at
 * {@link MAX_DEVICE_MANAGER_CALL_KEYS} keys per window; a key past the cap is
 * folded into {@link DEVICE_MANAGER_CALL_OVERFLOW}, still counted. The map is
 * emptied on every drain.
 */

/** Distinct (method, shape, caller) keys kept per window. */
export const MAX_DEVICE_MANAGER_CALL_KEYS = 256

/** The bucket a key past the cap is charged to. */
export const DEVICE_MANAGER_CALL_OVERFLOW = '(overflow)'

/** The caller of a call that carried no stamp: the hub's own tRPC surface. */
export const DEVICE_MANAGER_CALL_UNSTAMPED = '(unstamped)'

/** Keys named on the line per window. */
export const DEVICE_MANAGER_CALL_TOP_N = 12

/** One census window, matching the settings door census. */
export const DEVICE_MANAGER_CALL_CENSUS_WINDOW_MS = 60_000

/** One key's totals over a window. */
export interface DeviceManagerCallRow {
  readonly method: string
  /** `listAll` only: `slim|full` and `fleet|ids|addon`; empty for every other method. */
  readonly shape: string
  readonly caller: string
  readonly calls: number
  /** Rows summed over the calls that answered an array. */
  readonly rows: number
}

/** The census over one window. */
export interface DeviceManagerCallWindow {
  /** Busiest first by calls, then rows, at most the requested N. */
  readonly top: readonly DeviceManagerCallRow[]
  readonly totalCalls: number
  /** Calls whose key was folded into the overflow bucket. */
  readonly overflowCalls: number
  /** Distinct keys kept, overflow bucket excluded. */
  readonly keys: number
}

/** The counters one call adds to; `answered` is called once, if the call answers. */
export interface DeviceManagerCallTicket {
  readonly answered: (answer: unknown) => void
}

export interface DeviceManagerCallCensus {
  /** Count one call now; the ticket adds its rows when it answers. */
  record(method: string, input: unknown): DeviceManagerCallTicket
  /** The window since the last drain; the counters start again from zero. */
  drain(topN: number): DeviceManagerCallWindow
}

interface MutableCallRow {
  readonly method: string
  readonly shape: string
  readonly caller: string
  calls: number
  rows: number
}

function fieldOf(input: unknown, name: string): unknown {
  return typeof input === 'object' && input !== null ? Reflect.get(input, name) : undefined
}

function callerOf(input: unknown): string {
  const raw = fieldOf(input, 'callerAddonId')
  return typeof raw === 'string' && raw.length > 0 ? raw : DEVICE_MANAGER_CALL_UNSTAMPED
}

/** The shape of a `listAll` question: how much per device, and of which devices. */
function listingShapeOf(input: unknown): string {
  const projection = fieldOf(input, 'projection') === 'slim' ? 'slim' : 'full'
  const scope = Array.isArray(fieldOf(input, 'deviceIds'))
    ? 'ids'
    : typeof fieldOf(input, 'addonId') === 'string'
      ? 'addon'
      : 'fleet'
  return `${projection},${scope}`
}

export function createDeviceManagerCallCensus(
  maxKeys: number = MAX_DEVICE_MANAGER_CALL_KEYS,
): DeviceManagerCallCensus {
  let rows = new Map<string, MutableCallRow>()
  let overflow: MutableCallRow | null = null

  const rowFor = (method: string, shape: string, caller: string): MutableCallRow => {
    const key = JSON.stringify([method, shape, caller])
    const existing = rows.get(key)
    if (existing !== undefined) return existing
    if (rows.size >= maxKeys) {
      overflow ??= {
        method: DEVICE_MANAGER_CALL_OVERFLOW,
        shape: '',
        caller: DEVICE_MANAGER_CALL_OVERFLOW,
        calls: 0,
        rows: 0,
      }
      return overflow
    }
    const fresh: MutableCallRow = { method, shape, caller, calls: 0, rows: 0 }
    rows.set(key, fresh)
    return fresh
  }

  return {
    record(method, input) {
      const row = rowFor(method, method === 'listAll' ? listingShapeOf(input) : '', callerOf(input))
      row.calls += 1
      return {
        // Charged to the row the call was counted on, even when it answers
        // after a drain: that window is gone and its row with it.
        answered: (answer) => {
          if (Array.isArray(answer)) row.rows += answer.length
        },
      }
    },
    drain(topN) {
      const kept = [...rows.values()]
      const spill = overflow
      rows = new Map()
      overflow = null
      const totalCalls = kept.reduce((sum, row) => sum + row.calls, 0) + (spill?.calls ?? 0)
      const top = kept
        .map((row): DeviceManagerCallRow => ({ ...row }))
        .toSorted(
          (a, b) =>
            b.calls - a.calls ||
            b.rows - a.rows ||
            a.method.localeCompare(b.method) ||
            a.shape.localeCompare(b.shape) ||
            a.caller.localeCompare(b.caller),
        )
        .slice(0, topN)
      return {
        top,
        totalCalls,
        overflowCalls: spill?.calls ?? 0,
        keys: kept.length,
      }
    },
  }
}

/** One log line for a window: names and counts, never a value. */
export function formatDeviceManagerCallWindow(window: DeviceManagerCallWindow): string {
  const head = `device-manager calls: ${window.totalCalls} calls, ${window.keys} keys`
  const overflow = window.overflowCalls > 0 ? [`overflow ${window.overflowCalls}x`] : []
  const rows = window.top.map((row) => {
    const shape = row.shape.length > 0 ? `[${row.shape}]` : ''
    const answered = row.rows > 0 ? ` rows=${row.rows}` : ''
    return `${row.method}${shape} ${row.caller} ${row.calls}x${answered}`
  })
  return [head, ...overflow, ...rows].join(' | ')
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'then') === 'function'
  )
}

/**
 * The same provider, with every asynchronous cap method counted.
 *
 * A `Proxy`, so a method added to the capability tomorrow is counted without
 * being listed here. The `…Sync` resolvers are the registry's own hot path, not
 * a caller's question: they are handed through untouched, as is any member that
 * is not a function.
 */
export function withDeviceManagerCallCensus<P extends object>(
  provider: P,
  census: DeviceManagerCallCensus,
): P {
  const wrappers = new Map<string, (...args: unknown[]) => unknown>()
  return new Proxy(provider, {
    get(target, prop, receiver) {
      const member: unknown = Reflect.get(target, prop, receiver)
      if (typeof prop !== 'string' || typeof member !== 'function' || prop.endsWith('Sync')) {
        return member
      }
      const known = wrappers.get(prop)
      if (known !== undefined) return known
      const wrapper = (...args: unknown[]): unknown => {
        const ticket = census.record(prop, args[0])
        const out: unknown = Reflect.apply(member, target, args)
        if (isThenable(out)) {
          // Observed, never altered: the caller gets `out` itself, and a
          // rejection is the caller's to handle.
          out.then(ticket.answered, () => undefined)
        } else {
          ticket.answered(out)
        }
        return out
      }
      wrappers.set(prop, wrapper)
      return wrapper
    },
  })
}
