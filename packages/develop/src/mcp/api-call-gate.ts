/**
 * The gate in front of the public MCP's generic `api_call`. It decides, before a
 * byte leaves the machine, whether a catalogue method may be called with this
 * input by this credential. Everything it refuses names the reason, and — where
 * a curated tool already owns the operation — that tool.
 *
 * Order matters and is part of the contract: unknown path, subscription,
 * destructive denylist, secret-bearing method, secret field in the input, tier.
 *
 * What it cannot know: the catalogue carries no per-field "secret" marker for a
 * cap method's input (secret fields are declared on ADDON SETTINGS schemas, not
 * on cap inputs), so an input is judged by its key NAMES, deliberately wide: a
 * false refusal costs a curated-tool detour, a false allow puts a credential
 * through an assistant's transcript.
 */
import type { CredentialTier } from '../hub/credentials.js'
import type { ApiIndex, ApiMethod } from './api-index.js'
import { isSecretBearing } from './query-gate.js'

export type ApiCallDecision =
  | { readonly allowed: true; readonly method: ApiMethod }
  | { readonly allowed: false; readonly reason: string; readonly owner?: string | null }

/** Key names that mean a credential travels in the value. Lower-cased match. */
const SECRET_KEY =
  /password|passwd|passphrase|secret|token|apikey|api_key|privatekey|private_key|credential|accesskey|authkey|psk|cookie|bearer|pincode/i

/** Path of the first key at any depth whose name looks like a credential, or null. */
export function findSecretField(value: unknown, prefix = ''): string | null {
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const hit = findSecretField(item, `${prefix}[${String(i)}]`)
      if (hit !== null) return hit
    }
    return null
  }
  if (value === null || typeof value !== 'object') return null
  for (const [key, inner] of Object.entries(value)) {
    const here = prefix === '' ? key : `${prefix}.${key}`
    if (SECRET_KEY.test(key)) return here
    const hit = findSecretField(inner, here)
    if (hit !== null) return hit
  }
  return null
}

/**
 * Mutations a curated tool owns: the refusal sends the assistant there. A
 * path absent from this table that still matches {@link DESTRUCTIVE_NAME} or
 * {@link OPERATOR_ONLY_PATHS} is operator-only (done in the admin UI or the CLI).
 */
export const CURATED_OWNERS: ReadonlyMap<string, string> = new Map([
  ['addons.uninstallPackage', 'configure_addon_uninstall'],
  ['serverManagement.applyServerUpdate', 'ops_update_apply'],
])

/** Verbs that delete data, remove software or put an older state back. */
const DESTRUCTIVE_NAME =
  /^(delete|remove|purge|wipe|erase|destroy|uninstall|restore|installUpdate|applyServerUpdate|factoryReset|truncate|drop)/

/** Disruptive and irreversible-by-the-assistant operations that do not start with a destructive verb. */
const OPERATOR_ONLY_PATHS: ReadonlySet<string> = new Set([
  'nodes.restartNode',
  'nodes.restartProcess',
  'nodes.shutdownNode',
  'serverManagement.restartServer',
  'addons.restartServer',
  'powerSource.forceRestart',
])

const OPERATOR_ONLY_ROUTERS: ReadonlySet<string> = new Set(['keychainAdmin'])

function destructiveRefusal(path: string): ApiCallDecision | null {
  const [router = '', ...rest] = path.split('.')
  const name = rest.join('.')
  const owner = CURATED_OWNERS.get(path)
  if (owner !== undefined) {
    return {
      allowed: false,
      owner,
      reason: `${path} is destructive and has a curated tool: use ${owner}, which previews it and asks for a confirmation.`,
    }
  }
  if (
    DESTRUCTIVE_NAME.test(name) ||
    OPERATOR_ONLY_PATHS.has(path) ||
    OPERATOR_ONLY_ROUTERS.has(router)
  ) {
    return {
      allowed: false,
      owner: null,
      reason: `${path} deletes data, removes or replaces software, or restarts a node, and no curated tool owns it: it is operator-only (admin UI or CLI), not callable through api_call.`,
    }
  }
  return null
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
    const destructive = destructiveRefusal(path)
    if (destructive) return destructive
  }
  if (isSecretBearing(path)) {
    return {
      allowed: false,
      reason: `${path} returns or handles secret material; api_call never touches it.`,
    }
  }
  const secret = findSecretField(input)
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
