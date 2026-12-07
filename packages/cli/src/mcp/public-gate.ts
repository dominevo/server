import { MutationGate, redactSecretLike, redactToolArgs, type AuditSink } from '@dominevo/develop'

/**
 * The public MCP's mutation gate: always armed, and the audit line carries no
 * credential. `redactToolArgs` redacts by declaration and by key name; the
 * value patterns are added on top because an `api_call` input is free-form and
 * a refused call is audited too (a connection string under an innocent key).
 */
export function createPublicGate(audit?: AuditSink): MutationGate {
  return new MutationGate({
    allowMutations: true,
    ...(audit === undefined ? {} : { audit }),
    redactArgs: (args) => redactSecretLike(redactToolArgs(args)),
  })
}
