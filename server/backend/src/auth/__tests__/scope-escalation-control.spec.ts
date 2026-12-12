/**
 * A camera-control pass (`control: true`, planning#1173) hands its holder device
 * commands, so it survives only where the subject may command the devices.
 *
 * Disarm: drop `canControlOn` from `scopesWithin` and the refusal case fails;
 * drop it from `narrowShareGrant` and the intersect case fails.
 */
import type { CredentialScope, ShareViewGrant, UserScope } from '@dominevo/types'
import { shareViewGrantOf } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { intersectScopes, scopesWithin } from '../scope-escalation.js'

const VIEW_ONLY: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [5, 7] },
  access: ['view'],
}
const CAN_COMMAND: UserScope = {
  type: 'device',
  selector: { kind: 'ids', ids: [5, 7] },
  access: ['view', 'create'],
}

function pass(over: Partial<ShareViewGrant> = {}): CredentialScope {
  return {
    type: 'share-view',
    grant: { kind: 'grid-view', deviceIds: [5], control: true, ...over },
  }
}

describe('camera control pass escalation', () => {
  it('scopesWithin refuses a control pass for a subject who may only view', () => {
    const verdict = scopesWithin([pass()], [VIEW_ONLY])
    expect(verdict.ok).toBe(false)
  })

  it('scopesWithin allows it for a subject who may command the device', () => {
    expect(scopesWithin([pass()], [CAN_COMMAND]).ok).toBe(true)
  })

  it('scopesWithin allows a pass without control for a view-only subject', () => {
    expect(scopesWithin([pass({ control: undefined })], [VIEW_ONLY]).ok).toBe(true)
  })

  it('intersectScopes drops control (keeps the view) for a subject who may not command', () => {
    const out = intersectScopes([pass()], [VIEW_ONLY])
    const grant = shareViewGrantOf(out)
    expect(grant?.deviceIds).toEqual([5])
    expect(grant?.control).toBe(false)
  })

  it('intersectScopes keeps control for a subject who may command', () => {
    expect(shareViewGrantOf(intersectScopes([pass()], [CAN_COMMAND]))?.control).toBe(true)
  })

  it('intersectScopes drops control on a device the subject can command no more', () => {
    const out = intersectScopes([pass({ deviceIds: [5, 9] })], [CAN_COMMAND])
    const grant = shareViewGrantOf(out)
    expect(grant?.deviceIds).toEqual([5])
  })
})
