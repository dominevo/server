/**
 * The gate in front of the public MCP's generic `api_call`. It decides, before a
 * byte leaves the machine, whether a catalogue method may be called with this
 * input by this credential. Everything it refuses names the reason, and — where
 * a curated tool already owns the operation — that tool.
 *
 * Order matters and is part of the contract: unknown path, subscription,
 * mutation class (default deny, see api-call-policy.ts), secret-bearing
 * method, secret field or value in the input, tier.
 *
 * What it cannot know: the catalogue carries no per-field "secret" marker for a
 * cap method's input (secret fields are declared on ADDON SETTINGS schemas, not
 * on cap inputs), so an input is judged by its key NAMES, deliberately wide: a
 * false refusal costs a curated-tool detour, a false allow puts a credential
 * through an assistant's transcript.
 */
import type { CredentialTier } from '../hub/credentials.js'
import { CURATED_REASONS, classifyMutation, DESTRUCTIVE_NAME } from './api-call-policy.js'
import type { ApiIndex, ApiMethod } from './api-index.js'
import { isSecretBearing } from './query-gate.js'
import { findSecretField } from './secret-heuristics.js'

export type ApiCallDecision =
  | { readonly allowed: true; readonly method: ApiMethod }
  | {
      readonly allowed: false
      readonly reason: string
      readonly owner?: string | null
    }

export { CURATED_OWNERS, CURATED_REASONS } from './api-call-policy.js'
export { findSecretField } from './secret-heuristics.js'

function classRefusal(path: string): ApiCallDecision | null {
  const cls = classifyMutation(path)
  const [, ...rest] = path.split('.')
  switch (cls.kind) {
    case 'curated':
      return {
        allowed: false,
        owner: cls.tool,
        reason:
          CURATED_REASONS.get(path) ??
          `${path} has a curated tool: use ${cls.tool}, which previews it and asks for a confirmation.`,
      }
    case 'blocked':
      return {
        allowed: false,
        owner: null,
        reason: `${path} is blocked: ${cls.reason}. It is not callable through api_call.`,
      }
    case 'operator-only':
      return {
        allowed: false,
        owner: null,
        reason: `${path} is operator-only (admin UI or CLI) and no curated tool owns it: it is not callable through api_call.`,
      }
    case 'unclassified':
      return {
        allowed: false,
        owner: null,
        reason: `${path} is not classified for api_call (default deny): it is not callable through api_call until it is reviewed.`,
      }
    case 'callable':
      return DESTRUCTIVE_NAME.test(rest.join('.'))
        ? {
            allowed: false,
            owner: null,
            reason: `${path} reads as destructive and is refused even though it is listed as callable.`,
          }
        : null
  }
}

export function checkApiCall(
  index: ApiIndex,
  path: string,
  input: unknown,
  tier: CredentialTier,
): ApiCallDecision {
  const method = index.get(path)
  if (!method) {
    return {
      allowed: false,
      reason: `${path} is not in the API catalogue — find the right path with api_search, then api_describe it.`,
    }
  }
  if (method.kind === 'subscription') {
    return {
      allowed: false,
      reason: `${path} is a subscription; api_call only runs queries and mutations.`,
    }
  }
  if (method.kind === 'mutation') {
    const refusal = classRefusal(path)
    if (refusal) return refusal
  }
  if (isSecretBearing(path)) {
    return {
      allowed: false,
      reason: `${path} returns or handles secret material; api_call never touches it.`,
    }
  }
  const secret = findSecretField(input, path)
  if (secret !== null) {
    return {
      allowed: false,
      reason: `the input carries a secret-looking field (${secret}); credentials never travel through api_call — use the admin UI (a password field) or the curated tool that owns the credential.`,
    }
  }
  if (method.auth === 'admin' && tier !== 'admin') {
    return {
      allowed: false,
      reason: `${path} is admin-tier and this credential is not admin-scoped. Log in with an admin account via \`dominevo login\`.`,
    }
  }
  return { allowed: true, method }
}
