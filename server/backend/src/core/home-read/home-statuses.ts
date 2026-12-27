/**
 * The states of many devices, read so that a part which does not answer costs its own answer and no
 * other (planning#1665). A device is asked only for what a thing of its kind can say, and only while it is online;
 * the devices of one addon go together, a few calls at a time, so one that hangs cannot use the time
 * of the rest. What did not arrive is said, never taken for "nothing".
 */
import type { PlacedDevice } from './home-devices.js'
import type { HomeReads } from './ports.js'

/** A device and the capabilities it is asked about. */
export interface DeviceAsk {
  readonly device: PlacedDevice
  readonly caps: readonly string[]
}

export interface DeviceRead extends DeviceAsk {
  /** What was answered; one of `caps` that is not in here did not say. */
  readonly statuses: Readonly<Record<string, unknown>>
}

export interface StatusLimits {
  /** For one call; the hub itself gives up on a provider a little earlier. */
  readonly callMs: number
  /** For all of them: below the time a whole question has. */
  readonly totalMs: number
  readonly atOnce: number
  /** Of one addon. */
  readonly perOwner: number
}
export const STATUS_LIMITS: StatusLimits = { callMs: 4_000, totalMs: 7_000, atOnce: 8, perOwner: 2 }

/** The hub reads so many devices of one call side by side. */
const DEVICES_PER_CALL = 10

interface Group {
  readonly owner: string
  readonly caps: readonly string[]
  readonly deviceIds: readonly number[]
}

function groupsOf(asks: readonly DeviceAsk[]): readonly Group[] {
  const asked = asks.filter(({ device, caps }) => device.online && caps.length > 0)
  const byShape = new Map<string, DeviceAsk[]>()
  for (const ask of asked) {
    const shape = JSON.stringify([ask.device.addonId, ask.caps])
    byShape.set(shape, [...(byShape.get(shape) ?? []), ask])
  }
  return [...byShape.values()].flatMap((same) => {
    const [first] = same
    if (first === undefined) return []
    const ids = same.map(({ device }) => device.id)
    return Array.from({ length: Math.ceil(ids.length / DEVICES_PER_CALL) }, (_, at) => ({
      owner: first.device.addonId,
      caps: first.caps,
      deviceIds: ids.slice(at * DEVICES_PER_CALL, (at + 1) * DEVICES_PER_CALL),
    }))
  })
}

/** Resolves with the promise or with `null`: after the time, or when it fails. */
async function orNull<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  try {
    return await Promise.race([promise.catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Runs every group, never more than the limits allow; `stopped` ends it without the rest. */
function inTurns(
  groups: readonly Group[],
  limits: StatusLimits,
  work: (group: Group) => Promise<void>,
  stopped: () => boolean,
): Promise<void> {
  const waiting = [...groups]
  const running: Group[] = []
  return new Promise((resolve) => {
    const next = (): void => {
      if (stopped() || (waiting.length === 0 && running.length === 0)) return resolve()
      while (running.length < limits.atOnce) {
        const at = waiting.findIndex(
          ({ owner }) => running.filter((group) => group.owner === owner).length < limits.perOwner,
        )
        const [group] = at < 0 ? [] : waiting.splice(at, 1)
        if (group === undefined) return
        running.push(group)
        void work(group).finally(() => {
          running.splice(running.indexOf(group), 1)
          next()
        })
      }
    }
    next()
  })
}

/** The state of each device, in the order given. */
export async function readStatuses(
  reads: HomeReads,
  asks: readonly DeviceAsk[],
  limits: StatusLimits = STATUS_LIMITS,
): Promise<readonly DeviceRead[]> {
  const answered = new Map<number, Readonly<Record<string, unknown>>>()
  let over = false
  const work = async ({ deviceIds, caps: wanted }: Group): Promise<void> => {
    const statuses = await orNull(reads.statuses(deviceIds, wanted), limits.callMs)
    for (const id of deviceIds) {
      const said = Object.entries(statuses?.[String(id)] ?? {}).filter(
        ([, status]) => status !== null && status !== undefined,
      )
      answered.set(id, Object.fromEntries(said))
    }
  }
  await orNull(
    inTurns(groupsOf(asks), limits, work, () => over),
    limits.totalMs,
  )
  over = true
  return asks.map((ask) => ({ ...ask, statuses: answered.get(ask.device.id) ?? {} }))
}
