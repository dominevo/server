/**
 * The device credential of a PLAIN person (`grants: all-devices`, no legacy rows), minted by the
 * real provider and verified by the real verifier (planning#1544). An admin method added to a
 * cap of the grants list once dropped the whole cap from it, and the person's Watch showed no
 * camera; the walk below fails on that for any cap of either list.
 *
 * Disarm: drop the `adminGate` skip in `capability-scope-reach.ts`.
 */
import type { UserScope } from '@dominevo/types'
import { METHOD_ACCESS_MAP } from '@dominevo/types'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { authorizeProcedureFor } from '../../api/trpc/device-access.js'
import { agentFromPrincipal } from '../../api/trpc/trpc.context.js'
import { PERSON_MINTABLE_CAPABILITIES } from '../capability-scope-reach.js'
import { deviceCredentialGrants, type DeviceOwnerFacts } from '../device-credential.js'
import { credentialWorld } from './device-credential-world.js'

const PERSON: DeviceOwnerFacts = {
  isAdmin: false,
  scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }] satisfies UserScope[],
}
const SHARED = 7
const UNSHARED = 5
const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
  getOwner: () => 'bob',
  getGrantees: (id) => (id === SHARED ? ['alice'] : []),
}

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

describe.each(['phone', 'watch'] as const)("a plain person's %s credential", (surface) => {
  async function verified() {
    const { provider, verifier } = await credentialWorld({ alice: PERSON })
    const stamp = { callerAddonId: 'provider-personal-devices' }
    const out = await provider.mintDeviceToken({
      ...stamp,
      deviceId: 31,
      ownerUserId: 'alice',
      surface,
    })
    if (out.status !== 'ok') throw new Error('expected a token')
    const principal = await verifier.verify(out.token)
    if (principal === null) throw new Error('expected a principal')
    return principal
  }

  it('keeps every grant of its list that a person may carry', async () => {
    const { scopes } = await verified()
    const wanted = deviceCredentialGrants(surface).filter(
      (g) => g.type === 'capability' && PERSON_MINTABLE_CAPABILITIES.has(g.target),
    )
    expect(wanted.length).toBeGreaterThan(0)
    for (const grant of wanted) expect(scopes).toContainEqual(grant)
  })

  it('reads the tiles of a shared device and is refused an unshared one', async () => {
    const user = agentFromPrincipal(await verified())
    const ask = (path: string, input: unknown) =>
      authorizeProcedureFor(user, path, input, lookup).ok
    expect(user.scopes).toContainEqual({
      type: 'capability',
      target: 'device-tiles',
      access: ['view', 'create'],
    })
    expect(ask('deviceTiles.listSections', {})).toBe(true)
    expect(ask('deviceTiles.getTiles', { deviceIds: [SHARED], locale: 'en' })).toBe(true)
    expect(ask('deviceTiles.getTiles', { deviceIds: [UNSHARED], locale: 'en' })).toBe(false)
  })
})

it('no admin method of a cap a person may carry is mounted without the admin gate', () => {
  const open = Object.entries(METHOD_ACCESS_MAP).filter(
    ([, m]) => PERSON_MINTABLE_CAPABILITIES.has(m.capName) && m.role === 'admin' && !m.adminGate,
  )
  expect(open.map(([path]) => path)).toEqual([])
})
