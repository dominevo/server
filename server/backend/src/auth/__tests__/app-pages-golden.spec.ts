import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { APP_START_REFUSAL_MESSAGES } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { renderConsentPage } from '../../api/oauth2/consent-page.js'
import { appConfirmPage, appConfirmRefusalPage } from '../app-confirm-page.js'
import { appPasskeyPage, appPasskeyRefusalPage } from '../app-passkey-page.js'
import { appRefusedPage } from '../app-refused-route.js'
import { appSignInPage } from '../app-signin-page.js'

/**
 * The words of the hub's app landing pages come from the `server` catalog
 * (`app.*`, D858 / D1111). This golden was captured from the pages BEFORE the
 * words left the code, and it pins every page, in both languages, byte for
 * byte. Regenerate with `UPDATE_APP_PAGES_GOLDEN=1` only for a deliberate wording change.
 */
const GOLDEN = path.join(__dirname, '__fixtures__', 'app-pages.golden.json')
const LANGS = ['en', 'it'] as const
const REASONS = Object.keys(APP_START_REFUSAL_MESSAGES)
const CANCEL = 'dominevo://cb?error=cancelled'

function render(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const lang of LANGS) {
    out[`${lang}/confirm`] = appConfirmPage({
      lang,
      username: 'alice',
      token: 'tok-123',
      cancelHref: CANCEL,
    })
    out[`${lang}/confirm-expired`] = appConfirmRefusalPage(lang)
    out[`${lang}/passkey`] = appPasskeyPage(CANCEL, lang)
    out[`${lang}/passkey-refusal`] = appPasskeyRefusalPage('a message', lang)
    out[`${lang}/signin`] = appSignInPage({
      lang,
      cancelHref: CANCEL,
      sso: [{ id: 'corp', label: 'Corp', startPath: '/addon/auth-oidc/corp/start' }],
      redirect: 'dominevo://cb',
      passkeys: true,
    })
    out[`${lang}/signin-no-passkeys`] = appSignInPage({
      lang,
      cancelHref: CANCEL,
      sso: [],
      redirect: 'https://viewer.example.com/',
      passkeys: false,
    })
    out[`${lang}/refused-generic`] = appRefusedPage('nope', lang)
    for (const reason of REASONS) out[`${lang}/refused-${reason}`] = appRefusedPage(reason, lang)
    out[`${lang}/consent`] = renderConsentPage({
      lang,
      displayName: 'Home Assistant',
      username: 'alice',
      scopeSummary: 'read cameras',
      redirectUri: 'https://ha.example.com/cb',
      hidden: { state: 's1' },
    })
    out[`${lang}/consent-no-redirect`] = renderConsentPage({
      lang,
      displayName: 'Home Assistant',
      username: 'alice',
      scopeSummary: 'read cameras',
      hidden: {},
    })
  }
  return out
}

describe('the app landing pages, byte for byte', () => {
  it('render exactly the captured golden in English and Italian', () => {
    const rendered = render()
    if (process.env['UPDATE_APP_PAGES_GOLDEN'] === '1') {
      mkdirSync(path.dirname(GOLDEN), { recursive: true })
      writeFileSync(GOLDEN, `${JSON.stringify(rendered, null, 2)}\n`)
    }
    // A missing fixture is a failure, never a silent re-capture of whatever renders now.
    expect(existsSync(GOLDEN), `missing fixture ${GOLDEN}`).toBe(true)
    const golden: Record<string, string> = JSON.parse(readFileSync(GOLDEN, 'utf8'))
    expect(Object.keys(rendered).sort()).toEqual(Object.keys(golden).sort())
    for (const [name, html] of Object.entries(rendered)) expect(html, name).toBe(golden[name])
  })
})
