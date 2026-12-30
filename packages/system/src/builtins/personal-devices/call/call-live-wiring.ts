import {
  type AddonDataPlane,
  type CapCaller,
  forbiddenError,
  type IPersonalDeviceSelfProvider,
  type IScopedLogger,
  type PersonalDeviceCallPassRefusal,
  PersonalDeviceCallPassRefusalSchema,
  type PersonalDeviceCallPassResult,
} from '@dominevo/types'
import { CALL_LIVE_PREFIX, type CallLiveDeps, createCallLiveHandler } from './call-live-plane.js'
import {
  type CallPassIssueDeps,
  type CallPassIssuePorts,
  errorMessage,
  issueCallPass,
  logCallPassRefusal,
} from './call-pass-issue.js'
import { callerCanView, type CameraLookupDevice } from './doorbell-call-wiring.js'

/** The wiring of the call pass (route and method) and of the grants left from before (D1336). */

/** A device as the route reads it: the phone's owner, the camera's state. */
export interface CallRouteDevice extends CameraLookupDevice {
  readonly ownerUserId?: string | null
  readonly disabled?: boolean
}

/** What the hub is asked for a pass, however it is asked. */
export interface CallPassHubDeps {
  getDevice(deviceId: number): Promise<CallRouteDevice | null>
  /** `auth.usersWhoSeeDevice`. */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
  publicBase: CallPassIssuePorts['publicBase']
  mint: CallPassIssuePorts['mint']
}

export interface CallPassRouteDeps extends CallPassHubDeps {
  readonly plane: Pick<AddonDataPlane, 'serve'>
  readonly logger: IScopedLogger
  readonly calls: CallLiveDeps['calls']
}

export function callPassPorts(deps: CallPassHubDeps): CallPassIssuePorts {
  const getDevice = (deviceId: number): Promise<CallRouteDevice | null> => deps.getDevice(deviceId)
  return {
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
    publicBase: () => deps.publicBase(),
    mint: (input) => deps.mint(input),
  }
}

/** `call-live/<callId>`: the pass of one doorbell call, for the phone's device credential. */
export async function serveCallPasses(deps: CallPassRouteDeps): Promise<void> {
  await deps.plane.serve({
    prefix: CALL_LIVE_PREFIX,
    access: 'viewer',
    deviceExtension: true,
    handler: createCallLiveHandler({
      logger: deps.logger,
      calls: deps.calls,
      ports: {
        ownerOf: async (deviceId) => (await deps.getDevice(deviceId))?.ownerUserId ?? null,
        ...callPassPorts(deps),
      },
    }),
  })
}

export interface CallPassMethodDeps extends CallPassIssueDeps {
  /** Whether the phone is the caller's and runs as this installation; throws when unreadable. */
  isOwnInstallation(deviceId: number, installationId: string, caller: CapCaller): Promise<boolean>
}

/**
 * A person who signed in themselves: the hub stamps an administrator who did, and gives everybody
 * else who did a feature list. A device credential, a share link and a token have neither.
 */
function isSignedInPerson(caller: CapCaller): boolean {
  if (caller.deviceBinding !== undefined || caller.shareView === true) return false
  if (caller.viaToken === true) return false
  return caller.isAdmin ? caller.interactive === true : caller.features !== undefined
}

/** A refusal of the route, in the words of the method. */
function methodReasonOf(reason: string): PersonalDeviceCallPassRefusal {
  const known = PersonalDeviceCallPassRefusalSchema.safeParse(reason)
  return known.success ? known.data : 'unavailable'
}

/**
 * `personalDeviceSelf.callPass`: the same pass for the signed-in app. It never answers the call.
 */
export function buildCallPassMethod(
  deps: CallPassMethodDeps,
): Pick<IPersonalDeviceSelfProvider, 'callPass'> {
  const refused = (reason: PersonalDeviceCallPassRefusal): PersonalDeviceCallPassResult => ({
    status: 'refused',
    reason,
  })
  return {
    callPass: async ({ deviceId, installationId, callId, caller }) => {
      if (!isSignedInPerson(caller)) {
        logCallPassRefusal(deps.logger, deviceId, callId, 'not-a-signed-in-person')
        throw forbiddenError('The pass of a call is given to a signed-in person only')
      }
      let own: boolean
      try {
        own = await deps.isOwnInstallation(deviceId, installationId, caller)
      } catch (err: unknown) {
        logCallPassRefusal(deps.logger, deviceId, callId, 'unavailable', {
          error: errorMessage(err),
        })
        return refused('unavailable')
      }
      if (!own) {
        logCallPassRefusal(deps.logger, deviceId, callId, 'not-own-device')
        return refused('unknown')
      }
      const issued = await issueCallPass(deps, {
        phoneId: deviceId,
        callId,
        userId: caller.userId,
        isAdmin: caller.isAdmin,
      })
      if (issued.kind === 'unknown') return refused('unknown')
      if (issued.kind === 'refused') return refused(methodReasonOf(issued.reason))
      return { status: 'ok', ...issued.pass }
    },
  }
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
