/**
 * The data the `auth-oidc` catalogue meets on a node that saved its providers while the runner
 * group `auth` owned the record kind: written by hand, in the shape that release stored. The row
 * carries a MARK in its display name and a secret; the public client carries no secret, which the
 * migration must leave alone. The migration spec seeds from here.
 */
export const LEGACY_CLIENT_SECRET = 'ORIGINAL-SECRET'

export interface LegacyProviderBody {
  readonly displayName: string
  readonly icon: string
  readonly issuerUrl: string
  readonly clientId: string
  readonly redirectUri: string
  readonly scopes: string
  readonly usernameClaim: 'email' | 'preferred_username' | 'sub'
  readonly clientSecret?: string
}

export function legacyProvider(id: string, secret: string | null): LegacyProviderBody {
  return {
    displayName: `MARK-${id}`,
    icon: 'shield',
    issuerUrl: 'https://idp.example.com',
    clientId: 'c',
    redirectUri: '',
    scopes: 'openid',
    usernameClaim: 'preferred_username',
    ...(secret === null ? {} : { clientSecret: secret }),
  }
}
