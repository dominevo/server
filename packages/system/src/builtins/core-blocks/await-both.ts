/**
 * Two halves of one pass that run side by side: both are waited for, whatever
 * the other does, and neither failure hides the other.
 */
import { errMsg } from '@dominevo/types'

export async function awaitBoth(first: Promise<void>, second: Promise<void>): Promise<void> {
  const outcomes = await Promise.allSettled([first, second])
  const failures: readonly unknown[] = outcomes.flatMap((outcome) =>
    outcome.status === 'rejected' ? [outcome.reason] : [],
  )
  if (failures.length === 0) return
  if (failures.length === 1) throw failures[0]
  throw new AggregateError(failures, failures.map((failure) => errMsg(failure)).join('; '))
}
