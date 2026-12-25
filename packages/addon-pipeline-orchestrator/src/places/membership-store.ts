/**
 * Which places each device is inside: one durable row per device, so a hub
 * restart re-derives from the current fix instead of from nothing.
 */
import type { RecordsAccess } from '@dominevo/types'
import { z } from 'zod'
import { orchestratorRecordKinds, PlaceMembershipBodySchema } from '../record-kinds.js'

export type MembershipBody = z.infer<typeof PlaceMembershipBodySchema>

const LOAD_LIMIT = 10_000

export class MembershipStore {
  private readonly kind: ReturnType<RecordsAccess['kind']>

  constructor(records: RecordsAccess) {
    this.kind = records.kind(orchestratorRecordKinds['place-membership'])
  }

  async get(deviceId: number): Promise<MembershipBody | null> {
    const row = await this.kind.get(String(deviceId))
    if (row === null) return null
    const parsed = PlaceMembershipBodySchema.safeParse(row.data)
    return parsed.success ? parsed.data : null
  }

  async put(deviceId: number, body: MembershipBody): Promise<void> {
    await this.kind.put({ id: String(deviceId), deviceId, data: body })
  }

  async delete(deviceId: number): Promise<void> {
    await this.kind.delete(String(deviceId))
  }

  /** Every stored membership, by device id. */
  async all(): Promise<ReadonlyMap<number, MembershipBody>> {
    const page = await this.kind.query({ limit: LOAD_LIMIT })
    const out = new Map<number, MembershipBody>()
    for (const row of page.records) {
      const parsed = PlaceMembershipBodySchema.safeParse(row.data)
      const deviceId = Number(row.id)
      if (parsed.success && Number.isInteger(deviceId)) out.set(deviceId, parsed.data)
    }
    return out
  }
}
