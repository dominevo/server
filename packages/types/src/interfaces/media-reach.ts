/**
 * What a socket that serves many cameras is told about its caller (planning#1368).
 *
 * Such a plane has no camera in its address, so the hub cannot judge one at the upgrade. It writes the
 * cameras this person may watch on the request instead, and the plane judges every request for a
 * camera against them. Live, recordings, clips and talking are four questions of the API and one
 * person can hold different answers, so there are four lists.
 *
 * Both headers belong to the hub: a client's copy is dropped (`isHubOwnedRequestHeader`).
 */
import type { IncomingMessage } from 'node:http'

/** The cameras a caller may watch or talk to, one list per question. */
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

/** Who a connection is for: a person's app, or the live view a notification of theirs opened. */
export const CONNECTION_PLACE_HEADER = 'x-dominevo-connection-place'
export type ConnectionPlace = 'app' | 'live-view'

/** Live views from notifications that one person has at once: a few devices show the same one. */
export const LIVE_VIEW_PLACES = 4

/**
 * Is there a place for one more of this person? Everything of theirs counts against `max`, which the
 * app keeps to. A live view from a notification keeps to its own few places instead: the app never
 * takes the last one from it, and it takes no more than those from the app.
 */
export function hasPlace(
  own: readonly ConnectionPlace[],
  wanted: ConnectionPlace,
  max: number,
): boolean {
  if (wanted === 'app') return own.length < max
  return own.filter((place) => place === 'live-view').length < LIVE_VIEW_PLACES
}

export const MEDIA_REACH_KINDS = ['live', 'recordings', 'clips', 'talk'] as const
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
  const [live, recordings, clips, talk] = MEDIA_REACH_KINDS.map((kind, index) => {
    const part = parts[index] ?? ''
    return part.startsWith(`${kind}=`) ? idsOf(part.slice(kind.length + 1)) : null
  })
  if (!live || !recordings || !clips || !talk) return null
  return { live, recordings, clips, talk }
}

/**
 * The cameras whose values (boxes, motion, the sound level) a caller may read on a live stream
 * (D1354). Having the live picture gives none of them: the hub writes here what the caller would be
 * given today by the path each kind of value has outside a stream, one list per such path. The
 * header is the hub's own like the reach; a connection without it gets no values at all.
 */
export const MEDIA_VALUES_HEADER = 'x-dominevo-media-values'

/**
 * The paths a value has outside a stream. `events`: the events of the camera, as the hub's event
 * subscriptions hand them to this caller.
 */
export const MEDIA_VALUE_QUESTIONS = ['events'] as const
export type MediaValueQuestion = (typeof MEDIA_VALUE_QUESTIONS)[number]

export type MediaValuesReach = Readonly<Record<MediaValueQuestion, ReadonlySet<number>>>

/** Nobody's values: a notification pass, a device credential, a share link. */
export const NO_MEDIA_VALUES: MediaValuesReach = { events: new Set() }

/** The header value; `null` when it is too long to travel. */
export function encodeMediaValues(reach: MediaValuesReach): string | null {
  const text = MEDIA_VALUE_QUESTIONS.map((name) => `${name}=${rangesOf(reach[name])}`).join(';')
  return text.length > MEDIA_REACH_MAX_CHARS ? null : text
}

/**
 * `null` for anything that is not a whole stamp: nobody then gets a value. A list this build does
 * not know is left out, so a newer hub is read for what is known here.
 */
export function parseMediaValues(text: string): MediaValuesReach | null {
  const lists = new Map<string, ReadonlySet<number> | null>()
  for (const part of text.split(';')) {
    const at = part.indexOf('=')
    if (at <= 0 || lists.has(part.slice(0, at))) return null
    lists.set(part.slice(0, at), idsOf(part.slice(at + 1)))
  }
  const events = lists.get('events')
  if ([...lists.values()].includes(null) || events === undefined || events === null) return null
  return { events }
}

/** What the hub wrote on the upgrade of a plane that serves many cameras. */
export interface MediaConnectionStamp {
  readonly connectionId: string
  readonly reach: MediaReach
  readonly place: ConnectionPlace
  /** `null`: the hub wrote no whole stamp of values, so this connection has none to ask for. */
  readonly values: MediaValuesReach | null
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
  const place = req.headers[CONNECTION_PLACE_HEADER]
  if (reach === null || (place !== 'app' && place !== 'live-view')) return null
  const said = req.headers[MEDIA_VALUES_HEADER]
  const values = typeof said === 'string' ? parseMediaValues(said) : null
  return { connectionId, reach, place, values }
}
