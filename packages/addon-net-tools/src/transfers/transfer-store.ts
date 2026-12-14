/**
 * The transfer rows, read and written through `ctx.records` (D881). A thin door: the engine decides
 * WHEN a row is written (state transitions only), this decides how. A read that cannot finish
 * throws; a half-read list is never passed off as the whole one.
 */
import type { RecordKindHandle, RecordsAccess } from '@dominevo/types'
import { netToolsRecordKinds, type TransferItemBody, type TransferJobBody } from './record-kinds.js'

const PAGE = 1000
const MAX_PAGES = 100
const WRITE_CHUNK = 200

export interface TransferStore {
  putJob(job: TransferJobBody): Promise<void>
  getJob(jobId: string): Promise<TransferJobBody | null>
  /** Every job of one person. */
  jobsOf(owner: string): Promise<readonly TransferJobBody[]>
  /** Every job, whoever owns it: the restart reconcile and the sweep. */
  allJobs(): Promise<readonly TransferJobBody[]>
  putItems(items: readonly TransferItemBody[]): Promise<void>
  itemsOf(jobId: string): Promise<readonly TransferItemBody[]>
  /** The job and every one of its items. */
  deleteJob(jobId: string): Promise<void>
}

export const itemRowId = (jobId: string, itemId: string): string => `${jobId}:${itemId}`

async function readAll<T>(
  kind: RecordKindHandle<T>,
  where: Readonly<Record<string, string>> | undefined,
): Promise<readonly T[]> {
  const out: T[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await kind.query({
      ...(where === undefined ? {} : { where }),
      limit: PAGE,
      ...(cursor === undefined ? {} : { cursor }),
    })
    for (const row of answer.records) out.push(row.data)
    if (answer.nextCursor === null) return out
    cursor = answer.nextCursor
  }
  throw new Error(`record kind "${kind.name}" holds more than ${MAX_PAGES * PAGE} rows`)
}

export function createTransferStore(records: Pick<RecordsAccess, 'kind'>): TransferStore {
  const jobs = records.kind(netToolsRecordKinds['net-transfers'])
  const items = records.kind(netToolsRecordKinds['net-transfer-items'])
  return {
    putJob: async (job) => {
      await jobs.put({ id: job.jobId, data: job })
    },
    getJob: async (jobId) => (await jobs.get(jobId))?.data ?? null,
    jobsOf: (owner) => readAll(jobs, { owner }),
    allJobs: () => readAll(jobs, undefined),
    putItems: async (batch) => {
      for (let at = 0; at < batch.length; at += WRITE_CHUNK) {
        await items.putMany(
          batch.slice(at, at + WRITE_CHUNK).map((item) => ({
            id: itemRowId(item.jobId, item.itemId),
            data: item,
          })),
        )
      }
    },
    itemsOf: async (jobId) => [...(await readAll(items, { jobId }))].sort((a, b) => a.seq - b.seq),
    deleteJob: async (jobId) => {
      await items.deleteWhere({ where: { jobId } })
      await jobs.delete(jobId)
    },
  }
}
