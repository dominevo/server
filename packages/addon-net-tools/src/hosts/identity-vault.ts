import {
  isSecretMarker,
  type NetIdentity,
  type NetIdentityInput,
  NetIdentityMethodSchema,
  type NetReachSignIn,
} from '@dominevo/types'
import { z } from 'zod'
import type { StateCell } from '../state-cell.js'

/** The durable-state key; its secret members are listed in {@link IDENTITY_SECRET_PATHS}. */
export const IDENTITIES_STATE_KEY = 'identities'

/** Keychain-backed members of the identity rows, addressed by row id (D787). */
export const IDENTITY_SECRET_PATHS = [
  `${IDENTITIES_STATE_KEY}[id].password`,
  `${IDENTITIES_STATE_KEY}[id].privateKey`,
  `${IDENTITIES_STATE_KEY}[id].passphrase`,
] as const

/**
 * A stored identity. A secret member reads as its VALUE (a string), or as a
 * keychain MARKER when the keychain cannot serve it now — so it is `unknown`
 * here and narrowed where it is used. A marker round-trips untouched.
 */
export const StoredIdentitySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  username: z.string().min(1),
  method: NetIdentityMethodSchema,
  password: z.unknown().optional(),
  privateKey: z.unknown().optional(),
  passphrase: z.unknown().optional(),
})
export type StoredIdentity = z.infer<typeof StoredIdentitySchema>

export type ResolvedSignIn =
  | { readonly kind: 'sign-in'; readonly signIn: NetReachSignIn }
  /** No such identity, or it holds no secret for its method. */
  | { readonly kind: 'missing'; readonly detail: string }
  /** Stored, but the keychain cannot serve it now. Never treated as empty. */
  | { readonly kind: 'unavailable'; readonly detail: string }

export interface IdentityVault {
  list(): Promise<readonly NetIdentity[]>
  save(input: NetIdentityInput): Promise<NetIdentity>
  remove(identityId: string): Promise<boolean>
  resolve(identityId: string): Promise<ResolvedSignIn>
}

export interface IdentityVaultDeps {
  readonly identities: StateCell<readonly StoredIdentity[]>
  readonly newId: () => string
}

const present = (value: unknown): boolean =>
  (typeof value === 'string' && value.length > 0) || isSecretMarker(value)

const toView = (row: StoredIdentity): NetIdentity => ({
  id: row.id,
  label: row.label,
  username: row.username,
  method: row.method,
  hasPassword: present(row.password),
  hasPrivateKey: present(row.privateKey),
  hasPassphrase: present(row.passphrase),
})

/** The identities hosts refer to. Views never carry a secret; `resolve` is hub-internal. */
export function createIdentityVault(deps: IdentityVaultDeps): IdentityVault {
  const find = async (id: string): Promise<StoredIdentity | null> =>
    (await deps.identities.get()).find((row) => row.id === id) ?? null

  return {
    list: async () => (await deps.identities.get()).map(toView),
    save: async (input) => {
      const existing = input.id === undefined ? null : await find(input.id)
      // A secret the operator left out is KEPT: an edit of the label never clears it.
      const next: StoredIdentity = {
        id: existing?.id ?? deps.newId(),
        label: input.label,
        username: input.username,
        method: input.method,
        password: input.password ?? existing?.password,
        privateKey: input.privateKey ?? existing?.privateKey,
        passphrase: input.passphrase ?? existing?.passphrase,
      }
      await deps.identities.update((prev) =>
        existing === null ? [...prev, next] : prev.map((row) => (row.id === next.id ? next : row)),
      )
      return toView(next)
    },
    remove: async (identityId) => {
      if ((await find(identityId)) === null) return false
      await deps.identities.update((prev) => prev.filter((row) => row.id !== identityId))
      return true
    },
    resolve: async (identityId) => {
      const row = await find(identityId)
      if (row === null) return { kind: 'missing', detail: 'the identity no longer exists' }
      const secret = row.method === 'password' ? row.password : row.privateKey
      if (isSecretMarker(secret) || isSecretMarker(row.passphrase))
        return {
          kind: 'unavailable',
          detail: 'the keychain cannot serve this identity now',
        }
      if (typeof secret !== 'string' || secret.length === 0)
        return {
          kind: 'missing',
          detail: `the identity has no ${row.method} stored`,
        }
      const passphrase = typeof row.passphrase === 'string' ? row.passphrase : undefined
      return {
        kind: 'sign-in',
        signIn:
          row.method === 'password'
            ? { username: row.username, password: secret }
            : {
                username: row.username,
                privateKey: secret,
                ...(passphrase !== undefined ? { passphrase } : {}),
              },
      }
    },
  }
}
