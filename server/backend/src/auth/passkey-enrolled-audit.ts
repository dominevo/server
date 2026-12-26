/**
 * The `passkey-enrolled` row of a passkey an administrator registers for a user, through the
 * `user-passkeys` capability (planning#1625). The user's own way in, `auth.finishOwnPasskeyRegistration`,
 * writes its row itself and calls the provider directly, so one registration leaves one row.
 *
 * It sits on the procedure and not on the provider: the call may be served in this process or by a
 * forked runner, and only the procedure knows who asked and from where. The row is about the user
 * who can now sign in with the passkey; `by` names the administrator.
 */
import { z } from 'zod'
import { adminProcedure } from '../api/trpc/trpc.middleware.js'
import type { AuthNetworkPolicy } from './auth-network-policy.js'
import { FinishRegistrationSchema } from './passkey-provider.js'
import { type SignInAuditSink, signInOriginOf } from './sign-in-audit.js'

const ENROL_PATH = 'userPasskeys.finishRegistration'
const EnrolInputSchema = z.object({ userId: z.string() })

/** The admin procedure of the capability routers, auditing a passkey registration that succeeded. */
export function passkeyAuditedAdminProcedure(
  audit: SignInAuditSink,
  network: Pick<AuthNetworkPolicy, 'clientAddress'>,
) {
  return adminProcedure.use(async ({ ctx, next, path, getRawInput }) => {
    const result = await next()
    if (path !== ENROL_PATH || !result.ok) return result
    const input = EnrolInputSchema.safeParse(await getRawInput())
    // The procedure validated this input before it answered.
    if (!input.success) return result
    const enrolled = FinishRegistrationSchema.safeParse(result.data)
    await audit({
      action: 'passkey-enrolled',
      userId: input.data.userId,
      origin: signInOriginOf(ctx.req, ctx.req?.headers, network),
      ...(enrolled.success ? { credentialId: enrolled.data.credentialId } : {}),
      detail: { by: ctx.user.id },
    })
    return result
  })
}
