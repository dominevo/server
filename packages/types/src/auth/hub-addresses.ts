import { z } from 'zod'

/**
 * `auth.getHubAddresses` (public): the origins a client may try this hub at,
 * sorted by kind from the `local-network` address roles, never ranked. Origins
 * only (no path), nothing secret. The LAN fields, `hubId` and `version` are
 * `null` unless the caller is provably on the LAN (a direct private peer, or a
 * trusted proxy's forwarded private client), and every field is `null` (or empty)
 * when the hub does not know it, never a made-up value (D393).
 */
export const PublicHubAddressesSchema = z.object({
  hubId: z.string().nullable(),
  version: z.string().nullable(),
  lanHttps: z.string().nullable(),
  lanHttp: z.string().nullable(),
  public: z.string().nullable(),
  publicOthers: z.array(z.string()),
})
export type PublicHubAddresses = z.infer<typeof PublicHubAddressesSchema>
