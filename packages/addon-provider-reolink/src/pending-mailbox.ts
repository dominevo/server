import { z } from 'zod'

/** The pending mailbox as kept in the addon store: everything but the password (a keychain secret). */
export const PendingMailboxSchema = z.object({
  port: z.number().int(),
  bindHost: z.string().optional(),
  domain: z.string(),
  requireAuth: z.boolean(),
  username: z.string(),
})
export type PendingMailbox = z.infer<typeof PendingMailboxSchema>
