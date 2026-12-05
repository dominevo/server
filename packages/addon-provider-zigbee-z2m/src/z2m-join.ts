/**
 * Opening the network to new devices, asking whether it is open, removing a node. One
 * implementation each: the network page and the integration's custom actions both call these.
 */
import type { MeshJoinCredential, MeshJoinState } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { Z2mRequestError } from './z2m-client.js'
import type { Z2mHub } from './z2m-hub.js'
import type { Z2mSession } from './z2m-session.js'

/** The longest window the server accepts for permit join, in seconds. */
export const Z2M_PERMIT_JOIN_MAX_S = 254
export const Z2M_PERMIT_JOIN_DEFAULT_S = 60

/** What Zigbee2MQTT can be given to let one device in (`bridge/request/install_code/add`). */
export const Z2M_CREDENTIAL_KINDS = ['install-code'] as const

export type Now = () => number

/** The reason a request failed, without the topic prefix and without any secret that rode in it. */
export function requestReason(err: unknown, secret: string | null = null): string {
  const reason = err instanceof Z2mRequestError ? err.reason : errMsg(err)
  return secret === null || secret === '' ? reason : reason.split(secret).join('***')
}

export interface PermitJoinRequest {
  readonly seconds: number
  /** Dominevo device id of the router the node must join through. */
  readonly viaDeviceId?: number
  readonly credential?: MeshJoinCredential
}

/** Open (or close, with 0 seconds) the window; the answer is what was asked, until the server's `bridge/info` says more. */
export async function requestPermitJoin(
  hub: Z2mHub,
  session: Z2mSession,
  input: PermitJoinRequest,
  now: Now,
): Promise<MeshJoinState> {
  const integrationId = session.integrationId
  const seconds = Math.min(input.seconds, Z2M_PERMIT_JOIN_MAX_S)
  if (input.credential !== undefined && input.credential.kind !== 'install-code') {
    throw new Error(`Zigbee2MQTT does not take a ${input.credential.kind}`)
  }
  let via: { readonly deviceId: number; readonly name: string } | null = null
  if (input.viaDeviceId !== undefined && seconds > 0) {
    const ieee = hub.ieeeOf(integrationId, input.viaDeviceId)
    const device = ieee === null ? null : session.deviceOf(ieee)
    if (device === null) {
      throw new Error(`device ${input.viaDeviceId} is not a Zigbee2MQTT node of this network`)
    }
    via = { deviceId: input.viaDeviceId, name: device.friendly_name }
  }
  let codeAdded = false
  if (input.credential !== undefined && seconds > 0) {
    const secret = input.credential.value
    try {
      await session.request('bridge/request/install_code/add', { value: secret })
      codeAdded = true
    } catch (err: unknown) {
      throw new Error(requestReason(err, secret))
    }
  }
  try {
    await session.request('bridge/request/permit_join', {
      time: seconds,
      ...(via === null ? {} : { device: via.name }),
    })
  } catch (err: unknown) {
    if (codeAdded) {
      // The server has no request that takes an install code back: say so, so a code that stays
      // registered after a window that never opened is not a silent surprise.
      session.log.warn(
        'zigbee2mqtt: the join window did not open; the install code stays registered on the server (it has no request to remove one)',
        {
          tags: hub.tagsFor(integrationId, null) ?? undefined,
          meta: { reason: requestReason(err) },
        },
      )
    }
    throw new Error(requestReason(err))
  }
  hub.setJoinVia(integrationId, via === null ? null : via.deviceId)
  if (seconds > 0) hub.clearJoinEvents(integrationId)
  return {
    open: seconds > 0,
    closesAt: seconds > 0 ? now() + seconds * 1000 : null,
    via: via === null ? null : via.deviceId,
    supportsRouterJoin: true,
  }
}

/** Whether the server accepts new devices now, from its last `bridge/info`. */
export function joinStateOf(hub: Z2mHub, session: Z2mSession | null, now: Now): MeshJoinState {
  const info = session?.bridgeInfo ?? null
  const end = info?.permit_join_end ?? null
  const open = info?.permit_join === true && (end === null || end > now())
  const events = session === null ? [] : hub.joinEventsOf(session.integrationId)
  return {
    open,
    closesAt: open ? end : null,
    via: open && session !== null ? hub.joinViaOf(session.integrationId) : null,
    supportsRouterJoin: true,
    ...(events.length === 0 ? {} : { events: [...events] }),
  }
}

export interface RemoveRequest {
  /** IEEE address or friendly name. */
  readonly id: string
  readonly force: boolean
  readonly block: boolean
}

export type RemoveOutcome =
  | { readonly removed: true }
  | { readonly removed: false; readonly error: string }

/** `bridge/request/device/remove`; a refusal is the outcome, not a throw. */
export async function requestRemove(
  session: Z2mSession,
  input: RemoveRequest,
): Promise<RemoveOutcome> {
  try {
    await session.request('bridge/request/device/remove', {
      id: input.id,
      force: input.force,
      block: input.block,
    })
    return { removed: true }
  } catch (err: unknown) {
    return { removed: false, error: requestReason(err) }
  }
}

export interface RenameRequest {
  /** The device's current friendly name (or its IEEE address). */
  readonly from: string
  readonly to: string
  /** Also rename the Home Assistant entities (`homeassistant_rename`); false leaves them alone. */
  readonly alsoHomeAssistant: boolean
}

/** `bridge/request/device/rename`; the Home Assistant flag is exactly what the caller asked for. */
export async function sendRename(session: Z2mSession, input: RenameRequest): Promise<void> {
  await session.request('bridge/request/device/rename', {
    from: input.from,
    to: input.to,
    homeassistant_rename: input.alsoHomeAssistant,
  })
}

export type RenameOutcome =
  | { readonly renamed: true; readonly name: string }
  | { readonly renamed: false; readonly error: string }

/** The same request as an outcome: a refusal is the result, not a throw. */
export async function requestRename(
  session: Z2mSession,
  input: RenameRequest,
): Promise<RenameOutcome> {
  try {
    await sendRename(session, input)
    return { renamed: true, name: input.to }
  } catch (err: unknown) {
    return { renamed: false, error: requestReason(err) }
  }
}
