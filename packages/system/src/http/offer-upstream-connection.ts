/**
 * The hub hands a client's offer of a data channel to the plane that serves it (planning#1368). The
 * facility routes the call on the addon's listener; the headers are the hub's alone.
 *
 * The answer comes on the first line, and the call stays open for as long as the connection: when the
 * plane ends it, the connection is over; when the hub does, the plane ends the connection.
 */
import { request } from 'node:http'
import {
  type AddonDataPlaneEndpoint,
  CONNECTION_OFFER_HEADER,
  DATAPLANE_SECRET_HEADER,
} from '@dominevo/types'

/** Opening a socket on every address takes milliseconds; the first one loads the WebRTC stack. */
const ANSWER_MAX_MS = 10_000
const ANSWER_MAX_CHARS = 32 * 1024

export type UpstreamAnswer =
  | { readonly ok: true; readonly answer: string }
  | { readonly ok: false; readonly status: number; readonly reason: string }

/** The open call, as whoever follows the connection needs it. */
export interface UpstreamLine {
  destroy(): unknown
  once(event: 'close', listener: () => void): unknown
}

export interface UpstreamOffer {
  readonly line: UpstreamLine
  /** Sends the offer. Never rejects. */
  send(offer: string): Promise<UpstreamAnswer>
}

const BROKEN: UpstreamAnswer = { ok: false, status: 502, reason: 'unavailable' }

function parsed(text: string): object {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? value : {}
  } catch {
    return {}
  }
}

export function offerUpstreamConnection(
  endpoint: Pick<AddonDataPlaneEndpoint, 'baseUrl' | 'secret' | 'prefix'>,
  callerHeaders: Readonly<Record<string, string>>,
): UpstreamOffer {
  const call = request(`${endpoint.baseUrl}/${endpoint.prefix}`, {
    method: 'POST',
    // A connection of its own: it is held for as long as somebody watches.
    agent: false,
    headers: {
      ...callerHeaders,
      'content-type': 'application/sdp',
      [DATAPLANE_SECRET_HEADER]: endpoint.secret,
      [CONNECTION_OFFER_HEADER]: '1',
    },
  })
  call.on('error', () => {})
  const send = (offer: string): Promise<UpstreamAnswer> =>
    new Promise((resolve) => {
      if (call.destroyed) return resolve(BROKEN)
      const late = setTimeout(() => call.destroy(), ANSWER_MAX_MS)
      const settle = (answer: UpstreamAnswer): void => {
        clearTimeout(late)
        resolve(answer)
        if (!answer.ok) call.destroy()
      }
      call.on('close', () => settle(BROKEN))
      call.on('response', (res) => {
        const status = res.statusCode ?? 502
        let text = ''
        let answered = false
        const settleLine = (line: string): void => {
          if (answered) return
          answered = true
          const body = parsed(line)
          if (status === 200) {
            const sdp = 'answer' in body ? body.answer : null
            return settle(typeof sdp === 'string' ? { ok: true, answer: sdp } : BROKEN)
          }
          const reason = 'reason' in body ? String(body.reason) : 'unavailable'
          settle({ ok: false, status, reason })
        }
        res.setEncoding('utf8')
        res.on('error', () => {})
        res.on('data', (chunk: string) => {
          if (answered) return
          text += chunk
          if (text.length > ANSWER_MAX_CHARS) return settle(BROKEN)
          const end = text.indexOf('\n')
          if (status === 200 && end >= 0) settleLine(text.slice(0, end))
        })
        res.on('end', () => settleLine(status === 200 ? '' : text))
      })
      call.end(offer)
    })
  return { line: call, send }
}
