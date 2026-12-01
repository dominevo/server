import { describe, it, expect } from 'vitest'
import {
  adminSession,
  fakeVerifier,
  mintedToken,
  personSession,
} from '../../../auth/__tests__/fake-credential-verifier.js'
import { isAuthorizedHealthRequest } from '../health.routes.js'

// A challenge / bridge token authenticates nobody at the verifier, so it is
// simply absent here; a minted token and an account link verify but are not a
// person's login session.
const verifier = fakeVerifier({
  'valid-session': adminSession(),
  'viewer-session': personSession(),
  'minted-admin': mintedToken(['*']),
})

describe('isAuthorizedHealthRequest', () => {
  it('accepts a valid session Bearer', async () => {
    expect(
      await isAuthorizedHealthRequest({ authorization: 'Bearer valid-session' }, verifier),
    ).toBe(true)
  })

  it('accepts a non-admin person session: topology is for any signed-in person', async () => {
    expect(
      await isAuthorizedHealthRequest({ authorization: 'Bearer viewer-session' }, verifier),
    ).toBe(true)
  })

  it('accepts a valid session cookie', async () => {
    expect(
      await isAuthorizedHealthRequest({ cookie: 'dominevo_session=valid-session' }, verifier),
    ).toBe(true)
  })

  it('rejects anonymous, invalid, challenge and minted credentials', async () => {
    expect(await isAuthorizedHealthRequest({}, verifier)).toBe(false)
    expect(await isAuthorizedHealthRequest({ authorization: 'Bearer nope' }, verifier)).toBe(false)
    expect(
      await isAuthorizedHealthRequest({ authorization: 'Bearer minted-admin' }, verifier),
    ).toBe(false)
    expect(
      await isAuthorizedHealthRequest({ cookie: 'dominevo_session=challenge' }, verifier),
    ).toBe(false)
  })

  it('falls through a bad Bearer to a good cookie', async () => {
    expect(
      await isAuthorizedHealthRequest(
        { authorization: 'Bearer nope', cookie: 'dominevo_session=valid-session' },
        verifier,
      ),
    ).toBe(true)
  })
})
