/**
 * What a socket that serves many cameras is told about its caller (planning#1368).
 *
 * Such a plane has no camera in its address, so the hub cannot judge one at the upgrade. It writes the
 * cameras this person may watch on the request instead, and the plane judges every request for a
 * camera against them. Live, recordings and clips are three questions of the API and one person can
 * hold different answers, so there are three lists.
 *
 * Both headers belong to the hub: a client's copy is dropped (`isHubOwnedRequestHeader`).
 */
import type { IncomingMessage } from 'node:http'

/** The cameras a caller may watch, one list per question. */
export const MEDIA_REACH_HEADER = 'x-dominevo-media-reach'

/** The hub's name for this connection: what it ends it by. */
export const CONNECTION_ID_HEADER = 'x-dominevo-connection-id'

/** On a request of the hub to the addon's own listener: end the connection it names, for this reason. */
export const CONNECTION_END_HEADER = 'x-dominevo-connection-end'

/**
 * On a request of the hub to the addon's own listener: its body is a client's offer of a data channel.
 * The answer to it stays open for as long as the connection does ({@link CONNECTION_ANSWER_TYPE}).
 */
export const CONNECTION_OFFER_HEADER = 'x-dominevo-connection-offer'

/** The first line of the answer is `{"answer": "<sdp>"}`. Nothing follows it until the end. */
export const CONNECTION_ANSWER_TYPE = 'application/x-ndjson'

/** Why the hub ends an open connection. Each is a close reason of the media protocol. */
export const HUB_CONNECTION_ENDS = ['access-changed', 'signed-out', 'credential-expired'] as const
export type HubConnectionEnd = (typeof HUB_CONNECTION_ENDS)[number]

export function isHubConnectionEnd(value: unknown): value is HubConnectionEnd {
  return HUB_CONNECTION_ENDS.some((reason) => reason === value)
}

export const MEDIA_REACH_KINDS = ['live', 'recordings', 'clips'] as const
export type MediaReachKind = (typeof MEDIA_REACH_KINDS)[number]

export type MediaReach = Readonly<Record<MediaReachKind, ReadonlySet<number>>>

/** A stamp longer than this does not travel: the whole request head has 16 KB. */
export const MEDIA_REACH_MAX_CHARS = 8192

/** Ids in one list, however short its ranges are written. */
const MEDIA_REACH_MAX_IDS = 100_000

/** `1-4,9`: consecutive ids as one range, so a big fleet stays short. */
function rangesOf(ids: ReadonlySet<number>): string {
  const sorted = [...ids].toSorted((a, b) => a - b)
  const ranges = sorted.reduce<readonly (readonly [number, number])[]>((out, id) => {
    const last = out.at(-1)
    return last !== undefined && last[1] + 1 === id
      ? [...out.slice(0, -1), [last[0], id]]
      : [...out, [id, id]]
  }, [])
  return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(',')
}

function idsOf(text: string): ReadonlySet<number> | null {
  const ids = new Set<number>()
  if (text === '') return ids
  for (const part of text.split(',')) {
    const found = /^(\d{1,15})(?:-(\d{1,15}))?$/.exec(part)
    if (found === null) return null
    const from = Number(found[1])
    const to = found[2] === undefined ? from : Number(found[2])
    if (to < from || ids.size + (to - from) >= MEDIA_REACH_MAX_IDS) return null
    for (let id = from; id <= to; id++) ids.add(id)
  }
  return ids
}

/** The header value; `null` when it is too long to travel. */
export function encodeMediaReach(reach: MediaReach): string | null {
  const text = MEDIA_REACH_KINDS.map((kind) => `${kind}=${rangesOf(reach[kind])}`).join(';')
  return text.length > MEDIA_REACH_MAX_CHARS ? null : text
}

/** `null` for anything that is not a whole stamp: a plane then serves nobody. */
export function parseMediaReach(text: string): MediaReach | null {
  const parts = text.split(';')
  if (parts.length !== MEDIA_REACH_KINDS.length) return null
  const [live, recordings, clips] = MEDIA_REACH_KINDS.map((kind, index) => {
    const part = parts[index] ?? ''
    return part.startsWith(`${kind}=`) ? idsOf(part.slice(kind.length + 1)) : null
  })
  if (!live || !recordings || !clips) return null
  return { live, recordings, clips }
}

/** What the hub wrote on the upgrade of a plane that serves many cameras. */
export interface MediaConnectionStamp {
  readonly connectionId: string
  readonly reach: MediaReach
}

/** `null` when the hub's stamp is absent or not whole. */
export function mediaConnectionStampOf(
  req: Pick<IncomingMessage, 'headers'>,
): MediaConnectionStamp | null {
  const connectionId = req.headers[CONNECTION_ID_HEADER]
  const text = req.headers[MEDIA_REACH_HEADER]
  if (typeof connectionId !== 'string' || connectionId === '' || typeof text !== 'string') {
    return null
  }
  const reach = parseMediaReach(text)
  return reach === null ? null : { connectionId, reach }
}
