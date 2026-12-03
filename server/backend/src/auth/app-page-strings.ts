/**
 * Every word the hub's app landing pages show (D858) and the one rule that
 * picks the language.
 *
 * The words are catalog data: the `app.*` keys of the core `server` catalog
 * (`packages/system/src/i18n/<lang>.json`, D1111). That catalog is bundled into
 * the system package, so the pages, served before anyone is signed in, never
 * wait on a disk read. The pages (`app-confirm-page.ts`, `app-passkey-page.ts`,
 * `app-refused-route.ts`, the OAuth2 consent page) hold NO prose of their own:
 * they ask {@link appStrings}. A translation a catalog lacks shows the English;
 * a key neither has shows the key, and both are warned once. A page that
 * renders an English literal is a spec failure (`app-page-strings.spec.ts`),
 * and the pages are pinned byte for byte by `app-pages-golden.spec.ts`.
 *
 * Language choice ({@link resolveAppPageLang}): the `lang` the app sent
 * (allow-listed) wins; else the first supported tag of `Accept-Language`
 * (`it*` -> `it`); else English. Neither input is ever reflected into a page.
 */
import { getCatalogRegistry, SERVER_NAMESPACE } from '@dominevo/server/system'
import { type AppPageLang, type AppStartRefusal, parseAppPageLang } from '@dominevo/types'

export type { AppPageLang }

export const APP_PAGE_DEFAULT_LANG: AppPageLang = 'en'

/** The text of a page script, delivered as `data-s-*` attributes so the script itself stays constant (and its CSP hash too). */
export interface AppPageScriptStrings {
  readonly confirmExpired: string
  readonly passkeyUnsupported: string
  readonly passkeyUnavailable: string
  readonly passkeyCancelled: string
  readonly signInFailed: string
  readonly invalidCredentials: string
  readonly invalidCode: string
  readonly tooManyAttempts: string
  readonly passkeyFailed: string
  readonly approveDone: string
  readonly approveDenied: string
  readonly approveWrongUser: string
  readonly approveWrongCode: string
}

export interface AppPageStrings {
  readonly confirm: {
    readonly title: string
    readonly heading: string
    /** Two halves around the bold username: `before` + username + `after`. */
    readonly signedInAsBefore: string
    readonly signedInAsAfter: string
    readonly hint: string
    readonly continueLabel: string
    readonly cancel: string
    readonly noscript: string
  }
  readonly confirmExpired: {
    readonly title: string
    readonly body: string
    readonly hint: string
  }
  readonly approve: {
    readonly title: string
    readonly heading: string
    readonly accountLabel: string
    readonly addressLabel: string
    readonly deviceLabel: string
    readonly codeLabel: string
    readonly hint: string
    readonly button: string
    readonly deny: string
    readonly noscript: string
    readonly unknownValue: string
  }
  readonly approveGone: {
    readonly title: string
    readonly body: string
    readonly hint: string
  }
  readonly passkey: {
    readonly title: string
    readonly heading: string
    readonly body: string
    readonly button: string
    readonly cancel: string
    readonly noscript: string
  }
  readonly signin: {
    readonly title: string
    readonly heading: string
    readonly body: string
    readonly usernameLabel: string
    readonly passwordLabel: string
    readonly submit: string
    readonly passkeyButton: string
    readonly ssoPrefix: string
    readonly factorHeading: string
    readonly codeLabel: string
    readonly codeSubmit: string
    readonly factorPasskeyButton: string
    readonly cancel: string
    readonly noscript: string
  }
  readonly refused: {
    readonly title: string
    readonly hint: string
    readonly generic: string
    readonly reasons: Readonly<Record<AppStartRefusal, string>>
  }
  readonly consent: {
    readonly titlePrefix: string
    readonly headingPrefix: string
    readonly signedInAs: string
    readonly grantPrefix: string
    readonly sendingTo: string
    readonly allow: string
    readonly deny: string
  }
  readonly script: AppPageScriptStrings
}

/** The text of `key` in the `server` catalog; a key no catalog has shows as itself and is warned once (never a blank page). */
function textOf(lang: AppPageLang, key: string): string {
  return getCatalogRegistry().textOrEnglish(lang, SERVER_NAMESPACE, key) ?? key
}

/** Every word of the app landing pages, read from the `server` catalog (`app.*`) in `lang`, else English. */
export function appStrings(lang: AppPageLang): AppPageStrings {
  const t = (key: string): string => textOf(lang, key)
  return {
    confirm: {
      title: t('app.confirm.title'),
      heading: t('app.confirm.heading'),
      signedInAsBefore: t('app.confirm.signedInAsBefore'),
      signedInAsAfter: t('app.confirm.signedInAsAfter'),
      hint: t('app.confirm.hint'),
      continueLabel: t('app.confirm.continueLabel'),
      cancel: t('app.confirm.cancel'),
      noscript: t('app.confirm.noscript'),
    },
    confirmExpired: {
      title: t('app.confirmExpired.title'),
      body: t('app.confirmExpired.body'),
      hint: t('app.confirmExpired.hint'),
    },
    approve: {
      title: t('app.approve.title'),
      heading: t('app.approve.heading'),
      accountLabel: t('app.approve.accountLabel'),
      addressLabel: t('app.approve.addressLabel'),
      deviceLabel: t('app.approve.deviceLabel'),
      codeLabel: t('app.approve.codeLabel'),
      hint: t('app.approve.hint'),
      button: t('app.approve.button'),
      deny: t('app.approve.deny'),
      noscript: t('app.approve.noscript'),
      unknownValue: t('app.approve.unknownValue'),
    },
    approveGone: {
      title: t('app.approveGone.title'),
      body: t('app.approveGone.body'),
      hint: t('app.approveGone.hint'),
    },
    passkey: {
      title: t('app.passkey.title'),
      heading: t('app.passkey.heading'),
      body: t('app.passkey.body'),
      button: t('app.passkey.button'),
      cancel: t('app.passkey.cancel'),
      noscript: t('app.passkey.noscript'),
    },
    signin: {
      title: t('app.signin.title'),
      heading: t('app.signin.heading'),
      body: t('app.signin.body'),
      usernameLabel: t('app.signin.usernameLabel'),
      passwordLabel: t('app.signin.passwordLabel'),
      submit: t('app.signin.submit'),
      passkeyButton: t('app.signin.passkeyButton'),
      ssoPrefix: t('app.signin.ssoPrefix'),
      factorHeading: t('app.signin.factorHeading'),
      codeLabel: t('app.signin.codeLabel'),
      codeSubmit: t('app.signin.codeSubmit'),
      factorPasskeyButton: t('app.signin.factorPasskeyButton'),
      cancel: t('app.signin.cancel'),
      noscript: t('app.signin.noscript'),
    },
    refused: {
      title: t('app.refused.title'),
      hint: t('app.refused.hint'),
      generic: t('app.refused.generic'),
      reasons: {
        'bad-challenge': t('app.refused.reason.bad-challenge'),
        'bad-challenge-method': t('app.refused.reason.bad-challenge-method'),
        'bad-state': t('app.refused.reason.bad-state'),
        'bad-purpose': t('app.refused.reason.bad-purpose'),
        'bad-redirect': t('app.refused.reason.bad-redirect'),
        'combined-flow': t('app.refused.reason.combined-flow'),
      },
    },
    consent: {
      titlePrefix: t('app.consent.titlePrefix'),
      headingPrefix: t('app.consent.headingPrefix'),
      signedInAs: t('app.consent.signedInAs'),
      grantPrefix: t('app.consent.grantPrefix'),
      sendingTo: t('app.consent.sendingTo'),
      allow: t('app.consent.allow'),
      deny: t('app.consent.deny'),
    },
    script: {
      confirmExpired: t('app.script.confirmExpired'),
      passkeyUnsupported: t('app.script.passkeyUnsupported'),
      passkeyUnavailable: t('app.script.passkeyUnavailable'),
      passkeyCancelled: t('app.script.passkeyCancelled'),
      signInFailed: t('app.script.signInFailed'),
      invalidCredentials: t('app.script.invalidCredentials'),
      invalidCode: t('app.script.invalidCode'),
      tooManyAttempts: t('app.script.tooManyAttempts'),
      passkeyFailed: t('app.script.passkeyFailed'),
      approveDone: t('app.script.approveDone'),
      approveDenied: t('app.script.approveDenied'),
      approveWrongUser: t('app.script.approveWrongUser'),
      approveWrongCode: t('app.script.approveWrongCode'),
    },
  }
}

/** The first supported language of an `Accept-Language` value (by q, then order), or `undefined`. */
export function langFromAcceptLanguage(
  header: string | readonly string[] | undefined,
): AppPageLang | undefined {
  const value = typeof header === 'string' ? header : header?.join(',')
  if (value === undefined || value.length > 512) return undefined
  const ranked = value
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';')
      const q = params
        .map((p) => /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p)?.[1])
        .find((m) => m !== undefined)
      const weight = q === undefined ? 1 : Number.parseFloat(q)
      return { primary: tag.trim().toLowerCase().split('-')[0] ?? '', weight, index }
    })
    .filter((t) => Number.isFinite(t.weight) && t.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
  for (const { primary } of ranked) {
    const lang = parseAppPageLang(primary)
    if (lang !== undefined) return lang
  }
  return undefined
}

/** The page language: the app's `lang` (allow-listed), else `Accept-Language`, else English. */
export function resolveAppPageLang(input: {
  readonly lang?: unknown
  readonly acceptLanguage?: string | readonly string[]
}): AppPageLang {
  return (
    parseAppPageLang(input.lang) ??
    langFromAcceptLanguage(input.acceptLanguage) ??
    APP_PAGE_DEFAULT_LANG
  )
}
