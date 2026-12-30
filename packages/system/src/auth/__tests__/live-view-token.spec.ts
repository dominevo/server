/**
 * What the token of a notification's live view reaches beyond its grant, and a share link with the same
 * grant does not (planning#1368).
 *
 * Disarm (each was run): `liveViewTokenId` not asked for a procedure, or for a plane -> "a share link";
 * `target.liveView` not asked -> "a plane that does not serve it".
 */
import type { CredentialScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { type AuthPrincipal, authorize } from '../authorize.js'
import { LIVE_VIEW_TOKEN_METHODS } from '../share-view-access.js'

const grant: CredentialScope = {
  type: 'share-view',
  grant: { kind: 'grid-view', deviceIds: [31], adaptive: true, talk: true },
}
const link: AuthPrincipal = {
  subjectId: 'ann',
  scopes: [grant],
  isAdmin: false,
  interactive: false,
}
const liveView: AuthPrincipal = { ...link, liveViewTokenId: 'view-1' }

const calls = (principal: AuthPrincipal, path: string): boolean =>
  authorize(principal, { kind: 'procedure', path, input: {} }).ok
const enters = (principal: AuthPrincipal, serves: boolean): boolean =>
  authorize(principal, {
    kind: 'addon-route',
    addonId: 'stream-broker',
    method: 'GET',
    access: 'viewer',
    ...(serves ? { liveView: true } : {}),
  }).ok

describe('the token of a live view', () => {
  it('may ask for a connection of the media plane, and for nothing else of that kind', () => {
    for (const path of LIVE_VIEW_TOKEN_METHODS) expect(calls(liveView, path), path).toBe(true)
    for (const path of ['auth.mintToken', 'auth.createHandoffCode', 'intercom.startTalkSession']) {
      expect(calls(liveView, path), path).toBe(false)
    }
  })

  it('enters a plane that serves it, and not a plane that does not serve it', () => {
    expect(enters(liveView, true)).toBe(true)
    expect(enters(liveView, false)).toBe(false)
  })

  it('SECURITY: a share link with the same grant does neither', () => {
    for (const path of LIVE_VIEW_TOKEN_METHODS) expect(calls(link, path), path).toBe(false)
    expect(enters(link, true)).toBe(false)
  })
})
