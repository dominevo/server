/**
 * The last network map of each integration, kept in the addon's records so the mesh page is not
 * blank after a restart. It is a cache of what the server answered: a scan replaces it, the
 * server stays the truth. One row per integration, keyed by the integration id.
 */
import { defineRecordKinds, type RecordKindHandle } from '@dominevo/types/addon'
import { z } from 'zod'
import type { HeldMapStore } from './z2m-hub.js'
import type { HeldMap } from './z2m-mesh.js'
import { Z2mNetworkMapSchema } from './z2m-protocol.js'

const HeldMapBodySchema = z.object({
  readAt: z.number(),
  map: Z2mNetworkMapSchema,
})
type HeldMapBody = z.infer<typeof HeldMapBodySchema>

export const z2mMapRecordKinds = defineRecordKinds({
  'network-maps': {
    schema: HeldMapBodySchema,
    class: 'mirror',
    writeTrigger: 'an operator or a refresh scanned the Zigbee network map of an integration',
    retention: {
      none: 'one row per integration, replaced by each scan; it is a cache of the server answer',
    },
    // A large network answers several hundred nodes and links.
    maxDataBytes: 1024 * 1024,
  },
})

export class Z2mMapStore implements HeldMapStore {
  constructor(private readonly rows: RecordKindHandle<HeldMapBody>) {}

  async load(integrationId: string): Promise<HeldMap | null> {
    const row = await this.rows.get(integrationId)
    return row === null ? null : { readAt: row.data.readAt, map: row.data.map }
  }

  async save(integrationId: string, held: HeldMap): Promise<void> {
    await this.rows.put({ id: integrationId, data: { readAt: held.readAt, map: held.map } })
  }
}
