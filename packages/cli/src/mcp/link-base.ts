/**
 * The hub address the operator flagged for app connections
 * (`local-network.getAddresses().roles.appConnections`, D729/D734) — never an
 * environment variable and never a loopback address. When no usable address
 * exists the base is `null` with the reason, not a guess. The rule itself
 * (`pickLinkBase`) is the one copy the hub's own ops answers use.
 */
import type { HubClient } from '@dominevo/develop'
import { pickLinkBase, type OpsLinkBase } from '@dominevo/types'
import { z } from 'zod'
import { readQuery } from './ops-hub.js'

const AddressesSchema = z.looseObject({
  roles: z.looseObject({
    appConnections: z.looseObject({ resolved: z.array(z.string()) }),
  }),
})

export type LinkBase = OpsLinkBase

export async function resolveLinkBase(client: HubClient): Promise<LinkBase> {
  const read = await readQuery(client, 'localNetwork.getAddresses', undefined, AddressesSchema)
  if (!read.ok) return { base: null, reason: read.reason }
  return pickLinkBase(read.value)
}
