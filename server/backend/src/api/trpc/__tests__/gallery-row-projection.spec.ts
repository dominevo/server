/**
 * The gallery and export lists hold the rows of the cameras the caller may view (planning#1644),
 * through the real procedure middleware.
 *
 * Disarm: remove the `CAMERA_CUT_METHODS` branch of `trpc.middleware.ts` and the person rows fail.
 */
import { METHOD_ACCESS_MAP, type DeviceScopeLookup } from '@dominevo/server/system'
import type { CredentialScope } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPolicy, removePolicy } from '../../../__tests__/feature-policy-fixture.js'
import { CAMERA_CUT_METHODS } from '../gallery-row-projection.js'
import type { AuthenticatedAgent, TrpcContext } from '../trpc.context.js'
import { protectedProcedure, trpcRouter } from '../trpc.middleware.js'

const A = 31
const B = 32
const LENS_OF_A = 310

const lookup: DeviceScopeLookup = {
  getAncestors: (id) => (id === LENS_OF_A ? [A] : []),
  getType: () => 'camera',
  getLocation: () => null,
}

const ROWS = [
  { id: 'a', deviceId: A },
  { id: 'b', deviceId: B },
  { id: 'lens', deviceId: LENS_OF_A },
  { id: 'nameless' },
]
const SAMPLES = [
  { id: 'a', source: 'detected', deviceId: A },
  { id: 'b', source: 'detected', deviceId: B },
  { id: 'photo', source: 'photo' },
  { id: 'nameless', source: 'detected' },
]
const COVERS = [
  { id: 'a', coverMediaId: 1, coverBase64: 'x', coverDeviceId: A },
  { id: 'b', coverMediaId: 2, coverBase64: 'x', coverDeviceId: B },
  { id: 'photo', coverMediaId: 3, coverDeviceId: 0 },
  { id: 'nameless', coverMediaId: 4 },
  { id: 'none' },
]

const VIEWERS = [
  { deviceId: A, viewers: 1 },
  { deviceId: B, viewers: 2 },
  { deviceId: LENS_OF_A, viewers: 3 },
]
const FAILURES = [
  { deviceId: A, cause: 'ice-failed' },
  { deviceId: B, cause: 'ice-failed' },
  { deviceId: null, cause: 'ice-failed' },
]

const answers = (data: unknown) => protectedProcedure.query(() => data)
const router = trpcRouter({
  faceGallery: trpcRouter({
    listRecentFaces: answers(ROWS),
    listIdentitySamples: answers(SAMPLES),
    auditIdentitySamples: answers({ identityId: 'p', rows: SAMPLES }),
    listIdentities: answers(COVERS),
  }),
  plateGallery: trpcRouter({
    listPlates: answers(ROWS),
    searchPlates: answers(ROWS),
    listVehicleSamples: answers(ROWS),
    listVehicles: answers(COVERS),
  }),
  recordingExport: trpcRouter({ listExports: answers(ROWS) }),
  streamBroker: trpcRouter({
    getLiveViewerCounts: answers(VIEWERS),
    listRecentWebrtcConnectFailures: answers(FAILURES),
  }),
})

function callerWith(scopes: readonly CredentialScope[], isAdmin = false) {
  const user: AuthenticatedAgent = {
    id: 'u-1',
    username: 'ada',
    isAdmin,
    permissions: { isAdmin, allowedProviders: '*', allowedDevices: {} },
    isApiKey: false,
    interactive: true,
    scopes,
  }
  const ctx: TrpcContext = { user, deviceScopeLookup: lookup }
  return router.createCaller(ctx)
}

const feature = (featureId: string) => ({ kind: 'feature', featureId, effect: 'grant' }) as const
const person = () =>
  callerWith([
    {
      type: 'grants',
      items: [
        { kind: 'device', deviceId: A },
        feature('analytics.faces'),
        feature('analytics.plates'),
      ],
    },
  ])

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

describe('a person who holds camera A', () => {
  it('reads the rows of camera A and of its lens in every list', async () => {
    const c = person()
    const expected = [ROWS[0], ROWS[2]]
    expect(await c.faceGallery.listRecentFaces()).toEqual(expected)
    expect(await c.plateGallery.listPlates()).toEqual(expected)
    expect(await c.plateGallery.searchPlates()).toEqual(expected)
    expect(await c.plateGallery.listVehicleSamples()).toEqual(expected)
    expect(await c.recordingExport.listExports()).toEqual(expected)
  })

  it('reads the uploaded photographs beside the samples of camera A', async () => {
    const c = person()
    const expected = [SAMPLES[0], SAMPLES[2]]
    expect(await c.faceGallery.listIdentitySamples()).toEqual(expected)
    expect(await c.faceGallery.auditIdentitySamples()).toEqual({ identityId: 'p', rows: expected })
  })

  it('reads every known person and vehicle, with the covers of camera A', async () => {
    const c = person()
    const expected = [COVERS[0], { id: 'b' }, COVERS[2], { id: 'nameless' }, { id: 'none' }]
    expect(await c.faceGallery.listIdentities()).toEqual(expected)
    expect(await c.plateGallery.listVehicles()).toEqual(expected)
  })

  it('reads who watches, and what did not connect, for camera A and its lens', async () => {
    const c = person()
    expect(await c.streamBroker.getLiveViewerCounts()).toEqual([VIEWERS[0], VIEWERS[2]])
    expect(await c.streamBroker.listRecentWebrtcConnectFailures()).toEqual([FAILURES[0]])
  })

  it('without the faces feature, no uploaded photograph is a cover', async () => {
    const c = callerWith([{ type: 'grants', items: [{ kind: 'device', deviceId: A }] }])
    expect(await c.faceGallery.listIdentities()).toEqual([
      COVERS[0],
      { id: 'b' },
      { id: 'photo' },
      { id: 'nameless' },
      { id: 'none' },
    ])
  })
})

it('an administrator reads every row', async () => {
  const c = callerWith(['*'], true)
  expect(await c.faceGallery.listRecentFaces()).toEqual(ROWS)
  expect(await c.faceGallery.listIdentities()).toEqual(COVERS)
  expect(await c.recordingExport.listExports()).toEqual(ROWS)
  expect(await c.streamBroker.getLiveViewerCounts()).toEqual(VIEWERS)
  expect(await c.streamBroker.listRecentWebrtcConnectFailures()).toEqual(FAILURES)
})

it('every method of the table exists', () => {
  expect([...CAMERA_CUT_METHODS].filter((path) => METHOD_ACCESS_MAP[path] === undefined)).toEqual(
    [],
  )
})
