import type { AddonDataPlane, IScopedLogger } from '@dominevo/types'
import { CALL_LIVE_PREFIX, type CallLiveDeps, createCallLiveHandler } from './call-live-plane.js'
import { callerCanView, type CameraLookupDevice } from './doorbell-call-wiring.js'

/** The wiring of the call pass route and of the grants left from before (D1336). */

/** A device as the route reads it: the phone's owner, the camera's state. */
export interface CallRouteDevice extends CameraLookupDevice {
  readonly ownerUserId?: string | null
  readonly disabled?: boolean
}

export interface CallPassRouteDeps {
  readonly plane: Pick<AddonDataPlane, 'serve'>
  readonly logger: IScopedLogger
  readonly calls: CallLiveDeps['calls']
  getDevice(deviceId: number): Promise<CallRouteDevice | null>
  /** `auth.usersWhoSeeDevice`. */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
  publicBase: CallLiveDeps['ports']['publicBase']
  mint: CallLiveDeps['ports']['mint']
}

/** `call-live/<callId>`: the pass of one doorbell call, for the phone's device credential. */
export async function serveCallPasses(deps: CallPassRouteDeps): Promise<void> {
  const getDevice = (deviceId: number): Promise<CallRouteDevice | null> => deps.getDevice(deviceId)
  await deps.plane.serve({
    prefix: CALL_LIVE_PREFIX,
    access: 'viewer',
    deviceExtension: true,
    handler: createCallLiveHandler({
      logger: deps.logger,
      calls: deps.calls,
      ports: {
        ownerOf: async (deviceId) => (await getDevice(deviceId))?.ownerUserId ?? null,
        camera: async (deviceId) => {
          const device = await getDevice(deviceId)
          if (device === null) return 'camera-gone'
          return device.disabled === true ? 'camera-disabled' : 'ok'
        },
        canView: (userId, isAdmin, cameraId) =>
          callerCanView(
            {
              getDevice,
              usersWhoSeeDevice: (deviceId, userIds) => deps.usersWhoSeeDevice(deviceId, userIds),
            },
            { userId, isAdmin },
            cameraId,
          ),
        publicBase: deps.publicBase,
        mint: deps.mint,
      },
    }),
  })
}

/**
 * Calls live in memory, so a grant the hub still holds at this start belongs to no call: the
 * returned function ends every one, once. A failure is logged and the next run of it asks again.
 */
export function createLeftGrantsSweep(deps: {
  endAll(): Promise<unknown>
  readonly logger: IScopedLogger
}): () => void {
  let asked = false
  return () => {
    if (asked) return
    asked = true
    void deps.endAll().catch((err: unknown) => {
      asked = false
      deps.logger.warn('doorbell call: the live grants left from before could not be ended', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    })
  }
}
