/**
 * A camera-only person on their own phone, through the real `protectedProcedure` (D1338), as a
 * login session and as the phone's own device credential, whose verdict asks the owner.
 *
 * Disarm: make `ownPhoneReachOf` return null and the own-phone rows fail.
 */

import type { DeviceScopeLookup } from '@dominevo/server/system'
import type { GrantItem, UserScope } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { deviceCredentialScopes } from '../../../auth/device-credential.js'
import { authorizeProcedureFor } from '../device-access.js'
import type { AuthenticatedAgent, TrpcContext } from '../trpc.context.js'
import { protectedProcedure, trpcRouter } from '../trpc.middleware.js'

const CAMERA = 5
const OTHER_CAMERA = 6
const OWN_PHONE = 100
const FOREIGN_PHONE = 101

const OWNERS: Readonly<Record<number, string | null>> = {
  [CAMERA]: null,
  [OTHER_CAMERA]: null,
  [OWN_PHONE]: 'ada',
  [FOREIGN_PHONE]: 'bob',
}

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => 'camera',
  getLocation: () => null,
  getOwner: (id) => OWNERS[id],
  getGrantees: () => [],
}

const CAMERA_ONLY: GrantItem[] = [{ kind: 'device', deviceId: CAMERA }]
const OWNER_SCOPES: readonly UserScope[] = [{ type: 'grants', items: CAMERA_ONLY }]

const phoneRef = protectedProcedure
  .input(z.object({ deviceId: z.number(), cameraDeviceId: z.number().optional() }))
  .mutation(({ input }) => ({ deviceId: input.deviceId }))

const router = trpcRouter({
  personalDeviceSelf: trpcRouter({ answerCall: phoneRef }),
  personalDeviceApp: trpcRouter({ registerPush: phoneRef, sendSelfTestPush: phoneRef }),
})

const base = {
  id: 'ada',
  isAdmin: false,
  permissions: { isAdmin: false, allowedProviders: '*' as const, allowedDevices: {} },
}

const session: AuthenticatedAgent = {
  ...base,
  username: 'ada',
  isApiKey: false,
  interactive: true,
  scopes: OWNER_SCOPES,
}

const owner = { isAdmin: false, scopes: OWNER_SCOPES }

const credential: AuthenticatedAgent = {
  ...base,
  username: `token:push device ${OWN_PHONE}`,
  isApiKey: true,
  interactive: false,
  userDelegated: false,
  scopes: deviceCredentialScopes(owner),
  deviceBinding: OWN_PHONE,
  liveViewOwner: owner,
}

function caller(user: AuthenticatedAgent) {
  const ctx: TrpcContext = { user, deviceScopeLookup: lookup }
  return router.createCaller(ctx)
}

const FORBIDDEN = { code: 'FORBIDDEN' }

describe('a camera-only person on their own phone', () => {
  it('a session sets up push and answers a call, on the own phone alone', async () => {
    const c = caller(session)
    const own = { deviceId: OWN_PHONE }
    await expect(c.personalDeviceApp.registerPush(own)).resolves.toEqual(own)
    await expect(c.personalDeviceSelf.answerCall(own)).resolves.toEqual(own)
    const foreign = { deviceId: FOREIGN_PHONE }
    await expect(c.personalDeviceApp.registerPush(foreign)).rejects.toMatchObject(FORBIDDEN)
    await expect(c.personalDeviceSelf.answerCall(foreign)).rejects.toMatchObject(FORBIDDEN)
  })

  it('a camera the call names keeps needing its grant', async () => {
    const c = caller(session)
    const ask = (cameraDeviceId: number) =>
      c.personalDeviceApp.sendSelfTestPush({ deviceId: OWN_PHONE, cameraDeviceId })
    await expect(ask(CAMERA)).resolves.toEqual({ deviceId: OWN_PHONE })
    await expect(ask(OTHER_CAMERA)).rejects.toMatchObject(FORBIDDEN)
  })

  it('the phone credential answers for its own phone, and gains no other capability', async () => {
    const c = caller(credential)
    await expect(c.personalDeviceSelf.answerCall({ deviceId: OWN_PHONE })).resolves.toEqual({
      deviceId: OWN_PHONE,
    })
    await expect(
      c.personalDeviceSelf.answerCall({ deviceId: FOREIGN_PHONE }),
    ).rejects.toMatchObject(FORBIDDEN)
    await expect(c.personalDeviceApp.registerPush({ deviceId: OWN_PHONE })).rejects.toMatchObject(
      FORBIDDEN,
    )
    expect(
      authorizeProcedureFor(credential, 'snapshot.getSnapshot', { deviceId: OWN_PHONE }, lookup).ok,
    ).toBe(false)
  })
})
