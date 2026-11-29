import { describe, expect, it } from 'vitest'
import { userManagementInternal } from '../../auth/hub-sessions.js'
import { sessionHarness } from '../../auth/__tests__/session-test-harness.js'
import { profileLanguageOf } from '../profile-language.js'
import { resolveRequestLang } from '../request-lang.js'

function setup() {
  return sessionHarness([{ id: 'u1', username: 'ann', isAdmin: false, password: 'pw-ann-1' }])
}

describe('profileLanguageOf', () => {
  it('is undefined for a principal with no stored choice and for no principal', async () => {
    const h = setup()
    expect(await profileLanguageOf(() => h.registry, 'u1')).toBeUndefined()
    expect(await profileLanguageOf(() => h.registry, undefined)).toBeUndefined()
  })

  it('reads the chosen language, and it beats Accept-Language in the request language', async () => {
    const h = setup()
    // the owner's write path, through the same internal the router uses
    await userManagementInternal(h.registry)?.language.set('u1', 'it')
    const profile = await profileLanguageOf(() => h.registry, 'u1')
    expect(profile).toBe('it')
    expect(resolveRequestLang({ profileLanguage: profile, acceptLanguage: 'en' })).toBe('it')
  })

  it('never throws: an unreadable store is "not chosen"', async () => {
    const broken = {
      getSingleton: () => {
        throw new Error('boom')
      },
    }
    expect(await profileLanguageOf(() => broken, 'u1')).toBeUndefined()
  })
})
