/**
 * What `/api/auth/sso/finish` hands the browser besides a session (D782).
 *
 *  - Login page fragment `#challenge=…&factors=…` — the user signed in at the
 *    IdP and still owes an enrolled second factor; the
 *    page resumes at the factor step.
 *  - Login page fragment `#error=sso-not-linked&provider=…` — an OIDC identity
 *    nobody linked; no session was minted.
 *  - Login page fragment `#error=sso-state` — the sign-in was finished in a
 *    browser other than the one that started it, or was already used.
 *  - Login page fragment `#error=sso-idp-error&provider=…&redirectUri=…` — the
 *    identity provider refused the sign-in (a redirect URI it has not
 *    registered, usually); `redirectUri` is the exact callback to register.
 *  - Profile page query `?linked=…` / `?linkError=…` — the outcome of a link.
 *
 * A `#token=` fragment is the session itself and belongs to the auth context.
 */
import type { SecondFactorKind } from '@dominevo/sdk'
import i18n from '../i18n/index'

export type SsoReturn =
  | {
      readonly kind: 'challenge'
      readonly challengeToken: string
      readonly factors: readonly SecondFactorKind[]
    }
  | {
      readonly kind: 'error'
      readonly code: SsoReturnErrorCode
      readonly provider: string | null
      /** `sso-idp-error` only: the callback URI the hub sent, to register at the provider. */
      readonly redirectUri?: string
    }

export type SsoReturnErrorCode = 'sso-not-linked' | 'sso-state' | 'sso-idp-error'

/** The only callback shape the hub names: `/addon/auth-oidc/<id>/callback` on an http(s) origin. */
const OIDC_CALLBACK_PATH = /^\/addon\/auth-oidc\/[A-Za-z0-9._~-]+\/callback$/

/** The fragment is attacker-reachable text: show the URI only when it is such a callback. */
function validCallbackUri(value: string | null): string | null {
  if (value === null || value === '') return null
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return OIDC_CALLBACK_PATH.test(url.pathname) ? value : null
}

function isFactor(value: string): value is SecondFactorKind {
  return value === 'totp' || value === 'passkey'
}

export function parseSsoReturnFragment(hash: string): SsoReturn | null {
  if (!hash.startsWith('#')) return null
  const params = new URLSearchParams(hash.slice(1))
  const challenge = params.get('challenge')
  if (challenge !== null) {
    if (challenge.length === 0) return null
    const factors = (params.get('factors') ?? '').split(',').filter(isFactor)
    return factors.length === 0 ? null : { kind: 'challenge', challengeToken: challenge, factors }
  }
  const error = params.get('error')
  if (error === 'sso-not-linked' || error === 'sso-state') {
    return { kind: 'error', code: error, provider: params.get('provider') }
  }
  if (error === 'sso-idp-error') {
    const redirectUri = validCallbackUri(params.get('redirectUri'))
    return {
      kind: 'error',
      code: error,
      provider: params.get('provider'),
      ...(redirectUri !== null ? { redirectUri } : {}),
    }
  }
  return null
}

export function ssoReturnErrorMessage(
  code: SsoReturnErrorCode,
  providerLabel: string | null,
  redirectUri?: string,
): string {
  switch (code) {
    case 'sso-not-linked':
      return i18n.t('helpers.ssoReturn.notLinked', {
        provider: providerLabel ?? i18n.t('helpers.ssoReturn.signInFallback'),
      })
    case 'sso-state':
      return i18n.t('helpers.ssoReturn.state')
    case 'sso-idp-error':
      return redirectUri !== undefined
        ? i18n.t('helpers.ssoReturn.idpErrorUri', {
            provider: providerLabel ?? i18n.t('helpers.ssoReturn.signInFallback'),
            uri: redirectUri,
          })
        : i18n.t('helpers.ssoReturn.idpError', {
            provider: providerLabel ?? i18n.t('helpers.ssoReturn.signInFallback'),
          })
  }
}

export type ExternalLinkNotice =
  | { readonly kind: 'linked'; readonly provider: string }
  | { readonly kind: 'error'; readonly message: string }

const LINK_ERROR_KEYS: Readonly<Record<string, string>> = {
  expired: 'helpers.ssoReturn.link.expired',
  provider: 'helpers.ssoReturn.link.provider',
  session: 'helpers.ssoReturn.link.session',
  conflict: 'helpers.ssoReturn.link.conflict',
  state: 'helpers.ssoReturn.link.state',
}

export function externalLinkNotice(search: string): ExternalLinkNotice | null {
  const params = new URLSearchParams(search)
  const linked = params.get('linked')
  if (linked !== null && linked.length > 0) return { kind: 'linked', provider: linked }
  const reason = params.get('linkError')
  if (reason === null) return null
  return {
    kind: 'error',
    message: i18n.t(LINK_ERROR_KEYS[reason] ?? 'helpers.ssoReturn.link.failed'),
  }
}
