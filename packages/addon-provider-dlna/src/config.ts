import { isIP } from 'node:net'
import { z } from 'zod'

/** What a renderer's device keeps: who it is, and where its description was last seen. */
export const dlnaDeviceConfigSchema = z.object({
  /** The renderer's own id (UDN): the identity, whatever its address. */
  udn: z.string().min(1),
  /** The address that answered discovery. Nothing on another host is ever asked. */
  host: z.string().refine((host) => isIP(host) !== 0, 'an IP address'),
  /** The address of the description; asked only when it is on `host`. */
  location: z.string().min(1),
  model: z.string().nullable(),
})

export type DlnaDeviceConfig = z.infer<typeof dlnaDeviceConfigSchema>
