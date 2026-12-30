/**
 * The second way into the media plane (planning#1368): one WebRTC data channel, for an address where
 * the encrypted socket cannot open.
 *
 * The hub judged the caller and stamped the request as it stamps an upgrade; the places, the reach,
 * the sessions and the switch are the ones of the socket. The answer to the offer stays open while the
 * connection does: closing it here says that it is over, and the hub closing it ends the connection.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CONNECTION_ANSWER_TYPE,
  type DataPlaneHandler,
  errMsg,
  type IScopedLogger,
  MEDIA_CHANNEL_OFFER_MAX_CHARS,
} from '@dominevo/types'
import type { MediaSocketSettings } from '../media-socket/limits.js'
import type { MediaConnectionCaller, MediaConnections } from '../media-socket/media-connections.js'
import type { WeriftModule } from '../webrtc/werift-types.js'
import { type ChannelOffer, readChannelOffer } from './channel-offer.js'
import { answerChannel, type AnsweredChannel } from './channel-peer.js'
import { DataChannelCarrier } from './data-channel-carrier.js'
import { SETUPS_IN_TOTAL, SETUPS_PER_PERSON } from './limits.js'

export interface ChannelDoorDeps {
  readonly logger: IScopedLogger
  readonly connections: MediaConnections
  readonly settings: () => MediaSocketSettings
  readonly callerOf: (req: IncomingMessage) => MediaConnectionCaller | null
  readonly werift: () => Promise<WeriftModule>
  /** The addresses of this hub at home and on the mesh, as they are now. */
  readonly addresses: () => readonly string[]
}

export interface ChannelDoor {
  readonly offer: DataPlaneHandler
  /** Ends what is being set up; what is open ends with its session. */
  endSetups(detail: string): void
}

type Refusal = readonly [status: number, reason: string]

/** The body, or `null` when it is longer than an offer may be, or did not arrive. */
async function bodyOf(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let bytes = 0
  try {
    for await (const chunk of req) {
      const part = Buffer.from(chunk)
      bytes += part.byteLength
      // Of a long one the rest is dropped as it comes, so the refusal still gets out.
      if (bytes <= MEDIA_CHANNEL_OFFER_MAX_CHARS) chunks.push(part)
    }
  } catch {
    return null
  }
  return bytes > MEDIA_CHANNEL_OFFER_MAX_CHARS ? null : Buffer.concat(chunks).toString('utf8')
}

/** One that is being set up: from its place to the open channel. */
interface Setup {
  readonly userId: string
  end(detail: string): void
}

export function createChannelDoor(deps: ChannelDoorDeps): ChannelDoor {
  const { logger, connections, settings, callerOf } = deps
  const setups = new Map<string, Setup>()

  const refuse = (res: ServerResponse, [status, reason]: Refusal, detail?: string): void => {
    logger.info('media channel refused', {
      meta: { status, reason, ...(detail !== undefined ? { detail } : {}) },
    })
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ reason }))
  }

  const isBusy = (userId: string): boolean =>
    setups.size >= SETUPS_IN_TOTAL ||
    [...setups.values()].filter((setup) => setup.userId === userId).length >= SETUPS_PER_PERSON

  const answer = async (
    caller: MediaConnectionCaller,
    offer: ChannelOffer,
    res: ServerResponse,
  ): Promise<void> => {
    const { connectionId, userId } = caller
    let channel: AnsweredChannel | null = null
    /** Ended before there was a channel to close. */
    let ended: string | null = null
    const release = (): void => {
      setups.delete(connectionId)
      connections.free(connectionId)
    }
    const end = (detail: string): void => {
      ended ??= detail
      if (channel === null) release()
      else channel.close(detail)
    }
    setups.set(connectionId, { userId, end })
    // The hub's side of the line: gone, the connection is over.
    res.once('close', () => end('closed by the hub'))
    let opened = false
    try {
      const werift = await deps.werift()
      if (ended !== null) throw new Error(ended)
      channel = await answerChannel({
        werift,
        offer,
        addresses: deps.addresses(),
        opened: (open) => {
          opened = true
          setups.delete(connectionId)
          const carrier = connections.start(
            caller,
            (events) => new DataChannelCarrier(open, events),
          )
          if (carrier === null) throw new Error('its place is gone')
          return carrier
        },
        closed: (detail) => {
          release()
          if (!opened)
            logger.info('media channel not opened', { meta: { detail, connectionId, userId } })
          if (res.headersSent) res.end()
        },
      })
      if (ended !== null) return channel.close(ended)
      res.writeHead(200, { 'content-type': CONNECTION_ANSWER_TYPE, 'cache-control': 'no-store' })
      res.write(`${JSON.stringify({ answer: channel.answer })}\n`)
    } catch (err: unknown) {
      release()
      if (!res.headersSent && !res.destroyed) refuse(res, [503, 'unavailable'], errMsg(err))
    }
  }

  return {
    offer: async (req, res) => {
      if (!settings().enabled) return refuse(res, [404, 'switched-off'])
      const caller = callerOf(req)
      if (caller === null) return refuse(res, [403, 'no-caller'])
      const body = await bodyOf(req)
      const read = body === null ? null : readChannelOffer(body)
      if (read === null || !read.ok) {
        return refuse(res, [400, 'offer'], read === null ? 'too long' : read.detail)
      }
      // The line went while the offer was read: there is no close left to wait for.
      if (res.destroyed) {
        return void logger.info('media channel refused', { meta: { reason: 'the line is gone' } })
      }
      if (!settings().enabled) return refuse(res, [404, 'switched-off'])
      const full = isBusy(caller.userId) ? 'setups' : connections.reserve(caller)
      if (full !== null) {
        logger.warn('media channel: no place for another connection', {
          meta: { full, userId: caller.userId, connections: connections.size, setups: setups.size },
        })
        return refuse(res, [429, 'busy'])
      }
      await answer(caller, read.offer, res)
    },
    endSetups: (detail) => {
      for (const setup of [...setups.values()]) setup.end(detail)
    },
  }
}
