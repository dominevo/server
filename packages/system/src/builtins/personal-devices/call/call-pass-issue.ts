/**
 * The pass of one doorbell call (D1336): the steps the `call-live` route and
 * `personalDeviceSelf.callPass` share, so the two cannot drift. In order: standing of the phone,
 * state of the camera, may the person view it, the public base, the grant, the mint, the pass
 * given. Who asks, and that the phone is theirs, is the caller's to prove BEFORE this.
 */
import type { IScopedLogger, LiveViewMintInput, LiveViewMintResult } from '@dominevo/types'
import type { DoorbellCallService } from './doorbell-call-service.js'

export interface CallPassIssuePorts {
  camera(cameraId: number): Promise<'ok' | 'camera-gone' | 'camera-disabled'>
  canView(userId: string, isAdmin: boolean, cameraId: number): Promise<boolean>
  /** The public endpoint, or null when the hub has none now. */
  publicBase(): Promise<string | null>
  /** `live-view-link.mint`. */
  mint(input: LiveViewMintInput): Promise<LiveViewMintResult>
}

export interface CallPassIssueDeps {
  readonly logger: IScopedLogger
  readonly calls: Pick<
    DoorbellCallService,
    'standingOf' | 'grantFor' | 'passGiven' | 'releaseGrant'
  >
  readonly ports: CallPassIssuePorts
}

export interface CallPassAsk {
  readonly phoneId: number
  readonly callId: string
  readonly userId: string
  readonly isAdmin: boolean
  /**
   * Takes the call for this phone, once the person is known to view the camera; false when there
   * is nothing to take. Absent: asking for the pass never answers the call.
   */
  take?(): Promise<boolean>
}

export interface CallPass {
  readonly deviceId: number
  readonly talk: boolean
  readonly token: string
  readonly expiresAt: number
  readonly hubBase?: string
}

export type CallPassIssue =
  | { readonly kind: 'given'; readonly pass: CallPass }
  /** Every refusal of the call itself: the reason is in the log only. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'refused'; readonly status: number; readonly reason: string }

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The one log line of a refused pass. */
export function logCallPassRefusal(
  logger: IScopedLogger,
  phoneId: number,
  callId: string | null,
  reason: string,
  detail?: Record<string, unknown>,
): void {
  logger.info('call pass refused', {
    tags: { deviceId: phoneId },
    meta: { reason, callId, ...detail },
  })
}

export async function issueCallPass(
  deps: CallPassIssueDeps,
  ask: CallPassAsk,
): Promise<CallPassIssue> {
  const { logger, calls, ports } = deps
  const { phoneId, callId, userId } = ask
  const refuse = (
    status: number,
    reason: string,
    detail?: Record<string, unknown>,
  ): CallPassIssue => {
    logCallPassRefusal(logger, phoneId, callId, reason, detail)
    return { kind: 'refused', status, reason }
  }
  const unknown = (why: string): CallPassIssue => {
    logCallPassRefusal(logger, phoneId, callId, why)
    return { kind: 'unknown' }
  }
  /** Left out rather than refused: the phone already reached the hub on some address. */
  const publicBase = async (): Promise<string | null> => {
    try {
      return await ports.publicBase()
    } catch (err: unknown) {
      logger.warn('call pass: the public endpoint could not be read, left out', {
        tags: { deviceId: phoneId },
        meta: { callId, error: errorMessage(err) },
      })
      return null
    }
  }

  const standing = calls.standingOf(phoneId, callId)
  if (standing.kind === 'refused') return unknown(standing.reason)
  const { cameraId } = standing

  let camera: Awaited<ReturnType<CallPassIssuePorts['camera']>>
  let mayView: boolean
  try {
    camera = await ports.camera(cameraId)
    mayView = await ports.canView(userId, ask.isAdmin, cameraId)
  } catch (err: unknown) {
    return refuse(503, 'unavailable', { cameraId, error: errorMessage(err) })
  }
  if (camera !== 'ok') return refuse(409, camera, { cameraId })
  if (!mayView) return refuse(403, 'no-access', { cameraId })
  // Only a phone that may view the camera takes the call from the others.
  if (ask.take !== undefined && !(await ask.take())) return unknown('not-answerable')
  const base = await publicBase()

  const ref = calls.grantFor(phoneId, callId)
  if (ref === null) return unknown('over-meanwhile')
  let minted: LiveViewMintResult
  try {
    minted = await ports.mint({
      cameraDeviceId: cameraId,
      subjectUserId: userId,
      talk: true,
      grantRef: ref,
      holderDeviceId: phoneId,
    })
  } catch (err: unknown) {
    await calls.releaseGrant(phoneId, callId, ref)
    return refuse(503, 'mint-failed', { cameraId, error: errorMessage(err) })
  }
  if (minted.status === 'refused') {
    const over = calls.standingOf(phoneId, callId).kind === 'refused'
    await calls.releaseGrant(phoneId, callId, ref)
    if (over) return unknown('over-meanwhile')
    return refuse(minted.reason === 'no-access' ? 403 : 503, minted.reason, { cameraId })
  }
  if (!(await calls.passGiven(phoneId, callId, ref))) return unknown('over-meanwhile')
  logger.info('call pass given', {
    tags: { deviceId: phoneId },
    meta: { callId, cameraId, expiresAt: minted.expiresAt },
  })
  return {
    kind: 'given',
    pass: {
      deviceId: cameraId,
      talk: minted.talk,
      token: minted.token,
      expiresAt: minted.expiresAt,
      ...(base === null ? {} : { hubBase: base }),
    },
  }
}
