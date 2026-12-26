/**
 * The devices the hub stamps on a caller are the ones it would answer that very credential for
 * (planning#1644).
 *
 * Disarm: `authorizeProcedureFor(...)` answered true -> every row; `probes.some` for `probes.every`
 * -> the token row.
 */
import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { CredentialScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { authorizeProcedureFor, viewableDevicesOf } from '../device-access.js'
import type { AuthenticatedAgent } from '../trpc.context.js'

const A = 31
const B = 32
const LENS_OF_A = 310
const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === LENS_OF_A ? [A] : []),
  getType: () => 'camera',
  getLocation: () => null,
}
const deviceFleet = () => [{ id: A }, { id: B }, { id: LENS_OF_A }]

function agent(scopes: readonly CredentialScope[], person: boolean): AuthenticatedAgent {
  return {
    id: 'ann',
    username: 'ann',
    isAdmin: false,
    permissions: { isAdmin: false, allowedProviders: '*', allowedDevices: {} },
    isApiKey: !person,
    interactive: person,
    userDelegated: person,
    scopes,
  }
}
const person = (...ids: readonly number[]) =>
  agent([{ type: 'grants', items: ids.map((deviceId) => ({ kind: 'device', deviceId })) }], true)
const of = (user: AuthenticatedAgent | null, reach: Parameters<typeof viewableDevicesOf>[1]) =>
  viewableDevicesOf({ user, deviceFleet, deviceScopeLookup: lookup }, reach)

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

describe('the devices a credential may view', () => {
  it('a person: the granted camera with its lens, for every kind of media', () => {
    for (const reach of ['pictures', 'recordings', 'events', 'playback'] as const) {
      expect(of(person(A), reach)).toEqual([A, LENS_OF_A])
    }
    expect(of(person(), 'pictures')).toEqual([])
  })

  it('a token: its own reach, whoever minted it', () => {
    const ofCamera = agent(
      [{ type: 'device', selector: { kind: 'ids', ids: [B] }, access: ['view'] }],
      false,
    )
    expect(of(ofCamera, 'recordings')).toEqual([B])
    expect(of(ofCamera, 'playback')).toEqual([B])
    // A session plays footage and clips: a token for one of the two plays neither there.
    const ofFootage = agent([{ type: 'capability', target: 'recording', access: ['view'] }], false)
    expect(of(ofFootage, 'recordings')).toEqual([A, B, LENS_OF_A])
    expect(of(ofFootage, 'playback')).toEqual([])
  })

  it('a share link: the cameras it names, for its events and for no recorded playback', () => {
    const link = agent(
      [{ type: 'share-view', grant: { kind: 'events-view', deviceIds: [A] } }],
      false,
    )
    expect(of(link, 'events')).toEqual([A])
    expect(of(link, 'playback')).toEqual([])
  })

  it('nobody, or no fleet to judge: none', () => {
    expect(of(null, 'pictures')).toEqual([])
    expect(viewableDevicesOf({ user: person(A) }, 'pictures')).toEqual([])
  })

  it('a list of births or notes over every camera is refused, a named camera answered', () => {
    for (const method of ['listBirthDecisions', 'listArchivedDebugNotes', 'searchEvents']) {
      const ask = (input: unknown) =>
        authorizeProcedureFor(person(A), `pipelineAnalytics.${method}`, input, lookup)
      expect(ask({})).toMatchObject({ ok: false, reason: expect.stringContaining('deviceId') })
      expect(ask({ deviceId: B }).ok).toBe(false)
      expect(ask({ deviceId: A }).ok).toBe(true)
    }
  })
})
