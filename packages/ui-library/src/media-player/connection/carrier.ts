/**
 * What carries the messages of a media connection: a WebSocket today, a data channel later. Nothing
 * above this file knows which one it is.
 */
import {
  MEDIA_SOCKET_ROUTE,
  MEDIA_SUBPROTOCOL,
  SOUND_CONNECTION_QUERY,
} from '@dominevo/types/media-protocol'

export type CarrierKind = 'websocket' | 'datachannel'

export interface CarrierEvents {
  message(data: string | Uint8Array): void
  /** Once, at the end, whoever ended it. `code`: the close code, `null` for a carrier without one. */
  closed(code: number | null): void
}

export interface MediaCarrier {
  readonly kind: CarrierKind
  /** Sent here and not on the network yet: `bufferedAmount` of a socket and of a data channel. */
  readonly waitingBytes: number
  /** Before the carrier is open the message waits; after its end it is dropped. */
  send(data: string | Uint8Array<ArrayBuffer>): void
  close(code: number): void
}

export type DialCarrier = (events: CarrierEvents) => MediaCarrier

export interface MediaSocketAddress {
  /** `https://<hub>`, with the path in front when the hub is reached through one. */
  readonly hubUrl: string
  /** Good for one connection. `null`: the page is the hub's own, and its cookie says who asks. */
  readonly ticket: string | null
  /** As the link names it: the hub counts a connection for sound alone apart from the others. */
  readonly purpose?: ConnectionPurpose
}

/** What a connection beside the one of the page is for. */
export type ConnectionPurpose = 'sound'

function parsed(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** `null` for an address a page cannot open a socket to. */
export function mediaSocketUrl({ hubUrl, ticket, purpose }: MediaSocketAddress): string | null {
  const base = parsed(hubUrl)
  if (base === null || (base.protocol !== 'https:' && base.protocol !== 'http:')) return null
  const { addonId, prefix } = MEDIA_SOCKET_ROUTE
  const path = `${base.pathname.replace(/\/+$/, '')}/addon/${addonId}/${prefix}`
  const asked = [
    ...(ticket === null ? [] : [`ticket=${encodeURIComponent(ticket)}`]),
    ...(purpose === 'sound' ? [`${SOUND_CONNECTION_QUERY}=1`] : []),
  ]
  const query = asked.length === 0 ? '' : `?${asked.join('&')}`
  return `${base.protocol === 'https:' ? 'wss' : 'ws'}://${base.host}${path}${query}`
}

export function dialWebSocket(url: string, events: CarrierEvents): MediaCarrier {
  const socket = new WebSocket(url, MEDIA_SUBPROTOCOL)
  socket.binaryType = 'arraybuffer'
  let waiting: readonly (string | Uint8Array<ArrayBuffer>)[] = []
  socket.addEventListener('open', () => {
    const first = waiting
    waiting = []
    for (const data of first) socket.send(data)
  })
  socket.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (typeof data === 'string') events.message(data)
    else if (data instanceof ArrayBuffer) events.message(new Uint8Array(data))
  })
  // An error is always followed by the close, and says nothing a page may know.
  socket.addEventListener('close', ({ code }) => events.closed(code), { once: true })
  return {
    kind: 'websocket',
    get waitingBytes() {
      return socket.bufferedAmount
    },
    send: (data) => {
      if (socket.readyState === WebSocket.CONNECTING) waiting = [...waiting, data]
      else if (socket.readyState === WebSocket.OPEN) socket.send(data)
    },
    close: (code) => socket.close(code),
  }
}
