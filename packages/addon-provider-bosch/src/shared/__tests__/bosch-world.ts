import { makeInMemoryRecords, type RecordsAccess } from '@dominevo/types'

interface WorldSpec {
  readonly addonId: string
  readonly declare: (records: RecordsAccess) => Promise<unknown>
  /** Puts the integration's record straight into the declared kinds. */
  readonly seed: (records: RecordsAccess) => Promise<unknown>
}

/** An in-memory records world for the addon, holding the integration's record. */
export async function boschWorld(spec: WorldSpec) {
  const mem = makeInMemoryRecords(spec.addonId)
  await spec.declare(mem.records)
  await spec.seed(mem.records)
  return { mem }
}
