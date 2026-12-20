/**
 * The gate every ops call passes before a byte leaves the machine:
 * query-only, tier-checked, and never a credential-bearing method.
 */
import { isSecretBearing } from '@dominevo/types'
import type { CredentialTier } from '../hub/credentials.js'
import type { ApiIndex, ApiMethod } from './api-index.js'

export type GateDecision =
  | { readonly allowed: true; readonly method: ApiMethod }
  | { readonly allowed: false; readonly reason: string }

export { isSecretBearing }

export function gateQuery(index: ApiIndex, methodPath: string, tier: CredentialTier): GateDecision {
  const method = index.get(methodPath)
  if (!method) {
    return {
      allowed: false,
      reason: `${methodPath} is not in the generated API index (docs/reference/api.md) — check the path, or run \`npm run docs:generate\` if it is new.`,
    }
  }
  if (method.kind !== 'query') {
    return {
      allowed: false,
      reason: `${methodPath} is a ${method.kind}; the ops toolset is read-only and only calls queries.`,
    }
  }
  if (isSecretBearing(methodPath)) {
    return {
      allowed: false,
      reason: `${methodPath} returns secret material; the ops toolset never reads it.`,
    }
  }
  if (method.auth === 'admin' && tier !== 'admin') {
    return {
      allowed: false,
      reason: `${methodPath} is admin-tier and this credential is not admin-scoped. Log in with an admin account via \`dominevo login\`.`,
    }
  }
  return { allowed: true, method }
}
