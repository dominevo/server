/**
 * Every word the hub's app landing pages show (D858), in both languages, and
 * the one rule that picks the language.
 *
 * The pages (`app-confirm-page.ts`, `app-passkey-page.ts`, `app-refused-route.ts`,
 * the OAuth2 consent page) hold NO prose of their own: they ask {@link appStrings}.
 * A key present in one locale and not the other is a compile error AND a spec
 * failure; a page that renders an English literal is a spec failure
 * (`app-page-strings.spec.ts`).
 *
 * Language choice ({@link resolveAppPageLang}): the `lang` the app sent
 * (allow-listed) wins; else the first supported tag of `Accept-Language`
 * (`it*` -> `it`); else English. Neither input is ever reflected into a page.
 */
import {
  APP_START_REFUSAL_MESSAGES,
  type AppPageLang,
  type AppStartRefusal,
  parseAppPageLang,
} from '@dominevo/types'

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

const EN: AppPageStrings = {
  confirm: {
    title: 'Sign in the Dominevo app',
    heading: 'Sign in the Dominevo app?',
    signedInAsBefore: 'The Dominevo app on this device will be signed in as ',
    signedInAsAfter: '.',
    hint: 'Continue only if you just started this from the Dominevo app.',
    continueLabel: 'Continue',
    cancel: 'Cancel',
    noscript: 'JavaScript is required to continue.',
  },
  confirmExpired: {
    title: 'Confirmation expired',
    body: 'This sign-in confirmation is no longer valid.',
    hint: 'Close this window and start the sign-in again from the app.',
  },
  passkey: {
    title: 'Sign in with a passkey',
    heading: 'Sign in to Dominevo',
    body: 'Use a passkey saved on this device to sign in to the Dominevo app.',
    button: 'Sign in with a passkey',
    cancel: 'Cancel',
    noscript: 'JavaScript is required to use a passkey.',
  },
  signin: {
    title: 'Sign in to Dominevo',
    heading: 'Sign in to Dominevo',
    body: 'Sign in here to continue in the viewer you came from.',
    usernameLabel: 'Username',
    passwordLabel: 'Password',
    submit: 'Sign in',
    passkeyButton: 'Sign in with a passkey',
    ssoPrefix: 'Continue with ',
    factorHeading: 'Second step',
    codeLabel: 'Authentication code',
    codeSubmit: 'Verify',
    factorPasskeyButton: 'Use a passkey',
    cancel: 'Cancel',
    noscript: 'JavaScript is required to sign in.',
  },
  refused: {
    title: 'Sign-in request refused',
    hint: 'Close this window and try again from the app.',
    generic: 'The sign-in request was refused.',
    reasons: APP_START_REFUSAL_MESSAGES,
  },
  consent: {
    titlePrefix: 'Dominevo · Authorize ',
    headingPrefix: 'Authorize ',
    signedInAs: 'Signed in as ',
    grantPrefix: 'This will grant: ',
    sendingTo: 'Sending the authorization to ',
    allow: 'Allow',
    deny: 'Deny',
  },
  script: {
    confirmExpired: 'This confirmation expired. Start the sign-in again from the app.',
    passkeyUnsupported: 'This browser cannot use passkeys.',
    passkeyUnavailable: 'Passkeys are not available.',
    passkeyCancelled: 'The passkey request was cancelled.',
    signInFailed: 'Sign-in failed. Try again.',
    invalidCredentials: 'Wrong username or password.',
    invalidCode: 'That code is not valid.',
    tooManyAttempts: 'Too many attempts. Wait a moment and try again.',
    passkeyFailed: 'The passkey was not accepted.',
  },
}

const IT: AppPageStrings = {
  confirm: {
    title: "Accedi all'app Dominevo",
    heading: "Accedere all'app Dominevo?",
    signedInAsBefore: "L'app Dominevo su questo dispositivo accederà come ",
    signedInAsAfter: '.',
    hint: "Continua solo se hai appena avviato l'operazione dall'app Dominevo.",
    continueLabel: 'Continua',
    cancel: 'Annulla',
    noscript: 'Per continuare serve JavaScript.',
  },
  confirmExpired: {
    title: 'Conferma scaduta',
    body: 'Questa conferma di accesso non è più valida.',
    hint: "Chiudi questa finestra e riavvia l'accesso dall'app.",
  },
  passkey: {
    title: 'Accedi con una passkey',
    heading: 'Accedi a Dominevo',
    body: "Usa una passkey salvata su questo dispositivo per accedere all'app Dominevo.",
    button: 'Accedi con una passkey',
    cancel: 'Annulla',
    noscript: 'Per usare una passkey serve JavaScript.',
  },
  signin: {
    title: 'Accedi a Dominevo',
    heading: 'Accedi a Dominevo',
    body: 'Accedi qui per continuare nel viewer da cui arrivi.',
    usernameLabel: 'Nome utente',
    passwordLabel: 'Parola d’accesso',
    submit: 'Accedi',
    passkeyButton: 'Accedi con una passkey',
    ssoPrefix: 'Continua con ',
    factorHeading: 'Secondo passaggio',
    codeLabel: 'Codice di autenticazione',
    codeSubmit: 'Verifica',
    factorPasskeyButton: 'Usa una passkey',
    cancel: 'Annulla',
    noscript: 'Per accedere serve JavaScript.',
  },
  refused: {
    title: 'Richiesta di accesso rifiutata',
    hint: "Chiudi questa finestra e riprova dall'app.",
    generic: 'La richiesta di accesso è stata rifiutata.',
    reasons: {
      'bad-challenge': 'La richiesta di accesso non ha una sfida PKCE valida (S256).',
      'bad-challenge-method': 'È supportato solo il metodo PKCE S256.',
      'bad-state': 'La richiesta di accesso non ha uno state valido.',
      'bad-purpose': 'La richiesta di accesso indica uno scopo sconosciuto.',
      'bad-redirect':
        'La richiesta di accesso indica un indirizzo di ritorno che questo hub non accetta.',
      'combined-flow':
        "L'accesso dell'app non può essere combinato con il collegamento o con un popup.",
    },
  },
  consent: {
    titlePrefix: 'Dominevo · Autorizza ',
    headingPrefix: 'Autorizza ',
    signedInAs: 'Accesso eseguito come ',
    grantPrefix: 'Concederà: ',
    sendingTo: "Invio dell'autorizzazione a ",
    allow: 'Consenti',
    deny: 'Nega',
  },
  script: {
    confirmExpired: "Questa conferma è scaduta. Riavvia l'accesso dall'app.",
    passkeyUnsupported: 'Questo browser non supporta le passkey.',
    passkeyUnavailable: 'Le passkey non sono disponibili.',
    passkeyCancelled: 'La richiesta della passkey è stata annullata.',
    signInFailed: 'Accesso non riuscito. Riprova.',
    invalidCredentials: 'Nome utente o password errati.',
    invalidCode: 'Il codice non è valido.',
    tooManyAttempts: 'Troppi tentativi. Attendi un momento e riprova.',
    passkeyFailed: 'La passkey non è stata accettata.',
  },
}

export const APP_PAGE_STRINGS: Readonly<Record<AppPageLang, AppPageStrings>> = { en: EN, it: IT }

export function appStrings(lang: AppPageLang): AppPageStrings {
  return APP_PAGE_STRINGS[lang]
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
