/**
 * The devices that bind at least one of the given capabilities, from the
 * registry index: a few `listDeviceIdsByCaps` reads for the whole fleet, never a
 * `getBindings` per device (D648). Answered only when every read answered (D315).
 */
import { trpc } from '@dominevo/ui-library'
import { type Known, knownOf } from '../known'

/** The most capability names one read takes. */
const CAPS_PER_READ = 16

/** `capNames` is a constant of the caller: the number of reads must not change between renders. */
export function useDevicesWithCaps(
  capNames: readonly string[],
  enabled: boolean,
): Known<ReadonlySet<number>> {
  const reads = Array.from({ length: Math.ceil(capNames.length / CAPS_PER_READ) }, (_, i) =>
    capNames.slice(i * CAPS_PER_READ, (i + 1) * CAPS_PER_READ),
  )
  const queries = trpc.useQueries((t) =>
    reads.map((caps) => t.deviceManager.listDeviceIdsByCaps({ capNames: caps }, { enabled })),
  )
  const answers = queries.map((q) =>
    knownOf(
      {
        status: q.status,
        data: q.data,
        error: q.error === null ? null : { message: q.error.message },
      },
      (ids) => ids,
    ),
  )
  const failed = answers.find((a) => a.kind === 'unknown')
  if (failed !== undefined) return failed
  const ids = answers.flatMap((a) => (a.kind === 'known' ? [a.value] : []))
  return ids.length < answers.length
    ? { kind: 'pending' }
    : { kind: 'known', value: new Set(ids.flat()) }
}
