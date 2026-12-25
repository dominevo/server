/**
 * The devices that bind at least one capability with a command in the
 * vocabulary, from the registry index: a few `listDeviceIdsByCaps` reads for the
 * whole fleet, never a `getBindings` per device (D648). Answered only when every
 * read answered (D315).
 */
import { CAP_VOCABULARY_BY_NAME } from '@dominevo/types'
import { trpc } from '@dominevo/ui-library'
import { type Known, knownOf } from '../known'

/** The most capability names one read takes. */
const CAPS_PER_READ = 16

const COMMAND_CAPS: readonly string[] = Object.entries(CAP_VOCABULARY_BY_NAME).flatMap(
  ([cap, entry]) => ((entry?.actions?.length ?? 0) > 0 ? [cap] : []),
)
const READS: readonly (readonly string[])[] = Array.from(
  { length: Math.ceil(COMMAND_CAPS.length / CAPS_PER_READ) },
  (_, i) => COMMAND_CAPS.slice(i * CAPS_PER_READ, (i + 1) * CAPS_PER_READ),
)

export function useCommandableDevices(enabled: boolean): Known<ReadonlySet<number>> {
  const queries = trpc.useQueries((t) =>
    READS.map((caps) => t.deviceManager.listDeviceIdsByCaps({ capNames: [...caps] }, { enabled })),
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
