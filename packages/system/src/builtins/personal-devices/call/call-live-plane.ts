/**
 * `call-live/<callId>` — the pass of one doorbell call (D1336), for the phone's device credential.
 *
 * `GET` answers `{deviceId, talk, token, expiresAt, hubBase?}`, the shape of `live/<dlv>`: a
 * live-view token of the call's camera, tied to a grant that ends with the call. `POST
 * {"answered":true}` first marks the call answered by this phone. `DELETE` hangs up: the phone's
 * grant ends; it always answers 200.
 *
 * The device bound to the credential is "this phone", and the camera comes from the call record.
 * Every refusal of the call itself (unknown, over, not rung, declined, answered elsewhere, not the
 * caller's phone) is one answer, 404 `{reason:'unknown'}`: the reason is in the log only. Past
 * that: `camera-gone` | `camera-disabled` 409, `no-access` 403, and 503 for an unreadable
 * precondition or a failed mint. `hubBase` is left out when the hub has no public endpoint, or it
 * cannot be read: the address the phone asked on works already.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  dataPlaneCallerOf,
  type DataPlaneHandler,
  type IScopedLogger,
  type LiveViewMintInput,
  type LiveViewMintResult,
} from '@dominevo/types'
import type { DoorbellCallService } from './doorbell-call-service.js'

export const CALL_LIVE_PREFIX = 'call-live'

const MAX_CALL_ID = 128
const MAX_BODY_BYTES = 1024

export interface CallLivePorts {
  /** The user the personal device belongs to NOW; throws when it cannot be read. */
  ownerOf(phoneDeviceId: number): Promise<string | null>
  camera(cameraId: number): Promise<'ok' | 'camera-gone' | 'camera-disabled'>
  canView(userId: string, isAdmin: boolean, cameraId: number): Promise<boolean>
  /** The public endpoint, or null when the hub has none now. */
  publicBase(): Promise<string | null>
  /** `live-view-link.mint`. */
  mint(input: LiveViewMintInput): Promise<LiveViewMintResult>
}

export interface CallLiveDeps {
  readonly logger: IScopedLogger
  readonly calls: Pick<
    DoorbellCallService,
    'standingOf' | 'answerForPass' | 'grantFor' | 'passGiven' | 'releaseGrant' | 'hangUp'
  >
  readonly ports: CallLivePorts
}

function answerJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  res.end(text)
}

/** `{"answered": true}` and nothing else counts. */
async function saysAnswered(req: IncomingMessage): Promise<boolean> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buffer.byteLength
    if (size > MAX_BODY_BYTES) return false
    chunks.push(buffer)
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof body === 'object' && body !== null && 'answered' in body && body.answered === true
  } catch {
    return false
  }
}

function callIdOf(url: string | undefined): string | null {
  const [path = ''] = (url ?? '').split('?')
  const [callId, extra] = path.split('/').filter((part) => part.length > 0)
  if (callId === undefined || extra !== undefined || callId.length > MAX_CALL_ID) return null
  return callId
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function createCallLiveHandler(deps: CallLiveDeps): DataPlaneHandler {
  const { logger, calls, ports } = deps
  /** Left out rather than refused: the phone already reached the hub on some address. */
  const publicBase = async (phoneId: number, callId: string): Promise<string | null> => {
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
  return async (req, res) => {
    try {
      const method = req.method
      if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') {
        return answerJson(res, 405, { reason: 'method-not-allowed' })
      }
      const caller = dataPlaneCallerOf(req)
      if (caller.kind !== 'person' || caller.deviceBinding === null) {
        logger.info('call pass refused: not a device credential', { meta: { reason: 'scope' } })
        return answerJson(res, 403, { reason: 'scope' })
      }
      const phoneId = caller.deviceBinding
      const callId = callIdOf(req.url)
      const refuse = (status: number, reason: string, detail?: Record<string, unknown>): void => {
        logger.info('call pass refused', {
          tags: { deviceId: phoneId },
          meta: { reason, callId, ...detail },
        })
        answerJson(res, status, { reason })
      }
      /** One outside answer for every refusal of the call itself. */
      const unknown = (why: string): void => {
        logger.info('call pass refused', {
          tags: { deviceId: phoneId },
          meta: { reason: why, callId },
        })
        answerJson(res, 404, { reason: 'unknown' })
      }
      if (callId === null) return unknown('no-call-id')
      let owner: string | null
      try {
        owner = await ports.ownerOf(phoneId)
      } catch (err: unknown) {
        return refuse(503, 'unavailable', { error: errorMessage(err) })
      }
      if (owner !== caller.userId) return unknown('not-owner')
      if (method === 'DELETE') {
        await calls.hangUp(phoneId, callId)
        return answerJson(res, 200, { ok: true })
      }
      if (method === 'POST' && !(await saysAnswered(req))) return refuse(400, 'bad-request')

      const standing = calls.standingOf(phoneId, callId)
      if (standing.kind === 'refused') return unknown(standing.reason)
      const { cameraId } = standing

      let camera: Awaited<ReturnType<CallLivePorts['camera']>>
      let mayView: boolean
      try {
        camera = await ports.camera(cameraId)
        mayView = await ports.canView(caller.userId, caller.isAdmin, cameraId)
      } catch (err: unknown) {
        return refuse(503, 'unavailable', { cameraId, error: errorMessage(err) })
      }
      if (camera !== 'ok') return refuse(409, camera, { cameraId })
      if (!mayView) return refuse(403, 'no-access', { cameraId })
      // Only a phone that may view the camera takes the call from the others.
      if (method === 'POST' && !(await calls.answerForPass(phoneId, callId)).known) {
        return unknown('not-answerable')
      }
      const base = await publicBase(phoneId, callId)

      const ref = calls.grantFor(phoneId, callId)
      if (ref === null) return unknown('over-meanwhile')
      let minted: LiveViewMintResult
      try {
        minted = await ports.mint({
          cameraDeviceId: cameraId,
          subjectUserId: caller.userId,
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
      answerJson(res, 200, {
        deviceId: cameraId,
        talk: minted.talk,
        token: minted.token,
        expiresAt: minted.expiresAt,
        ...(base === null ? {} : { hubBase: base }),
      })
    } catch (err: unknown) {
      logger.warn('call pass failed', { meta: { error: errorMessage(err) } })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
