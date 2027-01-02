import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { RouteAccess } from './addon-routes.js'
import {
  CONNECTION_END_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_OFFER_HEADER,
  CONNECTION_PLACE_HEADER,
  type HubConnectionEnd,
  MEDIA_REACH_HEADER,
  MEDIA_VALUES_HEADER,
} from './media-reach.js'

/**
 * Per-listener shared-secret header the hub injects on every reverse-proxied
 * data-plane request and the addon's framework wrapper validates — so only the
 * hub can reach the addon's `127.0.0.1` listener. Defined here (shared by the
 * core proxy and the kernel listener) to keep both off a kernel↔core import.
 */
export const DATAPLANE_SECRET_HEADER = 'x-dominevo-dataplane-secret'

/**
 * The authenticated caller's username, written by the HUB gate on every
 * non-public data-plane request AFTER it verified the credential. Whatever the
 * client sent under this name is dropped first, so a plane may trust it as the
 * identity of the request, percent-encoded (a viewer's log batch is attributed with it, never
 * with a field of its own body).
 */
export const CALLER_USERNAME_HEADER = 'x-dominevo-user'

/**
 * The authenticated caller's user id, and whether the caller is an administrator ('1' or '0'),
 * written by the hub gate under the same rules as {@link CALLER_USERNAME_HEADER}. A plane whose
 * records belong to a user decides ownership on the id, never on a name.
 */
export const CALLER_USER_ID_HEADER = 'x-dominevo-user-id'
export const CALLER_IS_ADMIN_HEADER = 'x-dominevo-user-admin'

/**
 * The personal device a device credential is bound to (planning#1285), written by the
 * hub gate under the same rules as {@link CALLER_USER_ID_HEADER}; absent for every other
 * credential. A plane that declares `deviceExtension` decides ownership on it.
 */
export const CALLER_DEVICE_BINDING_HEADER = 'x-dominevo-device-binding'

/**
 * Which credential of theirs the caller came with, written by the hub gate under the same rules as
 * {@link CALLER_USER_ID_HEADER}. An opaque text without meaning outside the running hub: the same for
 * one login however often it is renewed, and for whatever that login opened with a ticket; another one
 * for every other login of the same person. Absent when nothing tells the credential from another of the
 * same person: a token without a row of its own. What belongs to one page and not to the person is kept
 * under it. Never logged, never sent to a client.
 */
export const CALLER_CREDENTIAL_HEADER = 'x-dominevo-user-credential'

/**
 * '1' when the caller signed in themselves, a person or an administrator; written by the hub gate
 * under the same rules as {@link CALLER_USER_ID_HEADER}, on every plane. Absent for a token whoever
 * made it, for a device credential, for an account link and for a share link. What a plane keeps for
 * ONE person is served on this and nothing less.
 */
export const CALLER_OWN_SESSION_HEADER = 'x-dominevo-user-session'

/**
 * The feature the plane declares, written by the hub gate under the same rules, and only when the
 * caller is a PERSON's own session that holds it. Absent for an administrator, who needs none, and
 * for a token: a token scoped to an addon's routes passes the gate of a plane with a feature, and
 * this is how the plane tells it from a person.
 */
export const CALLER_FEATURE_HEADER = 'x-dominevo-user-feature'

/**
 * A ticket to act for the person behind THIS request while it runs (planning#1665), written by the
 * hub gate under the same rules, only to a plane that declares `actsForPerson` and only for a
 * person's own session. The addon hands it back to `mcp.functionsFor` / `mcp.callFor`, which read
 * as that person; it ends with the request. It is a secret of the request: never logged, never sent
 * to a client.
 */
export const CALLER_TICKET_HEADER = 'x-dominevo-user-ticket'

/**
 * The scope of a share link (its kind, its device ids comma-separated), written by the hub gate
 * under the same rules, and only for a link: their presence is what makes a request a link's and
 * not a person's.
 */
export const SHARE_KIND_HEADER = 'x-dominevo-share-kind'
export const SHARE_DEVICES_HEADER = 'x-dominevo-share-devices'

/**
 * What the hub counts this client's attempts against, on a request it hands to an addon ROUTE
 * handler (never on a data plane). An opaque text: the client address, or what the
 * hub counts a client by when it does not know the address. An addon that limits per client uses it as is and never reads a
 * forwarding header, which is the client's own to write.
 */
export const CLIENT_KEY_HEADER = 'x-dominevo-client-key'

/**
 * RESPONSE header: the camera whose media an answer carries, written by the handler of a plane
 * whose gate is judged on the answer ({@link isAnswerJudgedGate}) and read by the hub before the
 * first byte is relayed. The hub removes it from every reply: it never reaches a client.
 * {@link MEDIA_WITHOUT_CAMERA} says the picture was never taken by a camera.
 */
export const MEDIA_DEVICE_HEADER = 'x-dominevo-media-device'

/** The {@link MEDIA_DEVICE_HEADER} value of a picture no camera took (an uploaded photograph). */
export const MEDIA_WITHOUT_CAMERA = 0

/** The coded reason of a refusal on a plane whose address names the camera. */
export const CAMERA_NOT_ALLOWED_REASON = 'camera-not-allowed'

const HUB_OWNED_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  CALLER_USERNAME_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_CREDENTIAL_HEADER,
  CALLER_OWN_SESSION_HEADER,
  CALLER_FEATURE_HEADER,
  CALLER_TICKET_HEADER,
  SHARE_KIND_HEADER,
  SHARE_DEVICES_HEADER,
  CLIENT_KEY_HEADER,
  MEDIA_REACH_HEADER,
  MEDIA_VALUES_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_END_HEADER,
  CONNECTION_OFFER_HEADER,
  CONNECTION_PLACE_HEADER,
])

/**
 * Whether only the hub may write this request header. Every door that hands a client's request to
 * an addon drops the client's copy of one, then writes the hub's own.
 */
export function isHubOwnedRequestHeader(name: string): boolean {
  return HUB_OWNED_REQUEST_HEADERS.has(name.toLowerCase())
}

/**
 * Addon HTTP **data-plane** — a generic, framework-level mechanism for an addon
 * to serve HTTP responses of ANY shape (files with `Range`, live streams, large
 * dynamic payloads) through the **hub's own port**, with the **addon producing
 * the bytes itself**.
 *
 * Why this exists (vs the `addon-routes` control plane): control routes return a
 * small JSON/redirect envelope captured over the unary UDS cap channel — fine for
 * APIs, wrong for media (the cap channel must not carry bytes, and an envelope
 * can't stream). The data plane instead binds a `127.0.0.1` HTTP listener IN THE
 * ADDON'S OWN PROCESS and lets the hub **reverse-proxy** to it: the handler gets
 * the REAL Node `req`/`res`, so HTTP `Range`, backpressure and client-disconnect
 * are handled natively by the addon; the hub only authenticates and pipes.
 *
 * Properties: same HTTPS/cert/origin as the admin-ui (no mixed content, no CORS,
 * no extra cert prompt), framework auth at the hub (scoped token / addon scope /
 * session cookie), no absolute filesystem path ever crosses the wire, and the
 * model extends to remote agents (the hub proxies the agent's data-plane URL).
 */
export interface AddonDataPlane {
  /**
   * Host a data-plane reachable at `/addon/<addonId>/<prefix>/*` through the hub.
   * Binds a localhost listener in this process and registers it with the hub.
   * Returns a handle; `dispose()` (also run automatically on shutdown) tears the
   * listener down and deregisters it. The handler's own `cache-control` reaches the client; every answer the
   * framework or the hub gives by itself (401, 403, 404, 429, 500, 502) is `no-store`.
   */
  serve(options: AddonDataPlaneServeOptions): Promise<AddonDataPlaneHandle>
  /**
   * Host a data-plane that is a streaming reverse-proxy to an operator-configured
   * upstream (a user's own backend). Same hub-side auth as `serve`. The framework
   * owns the whole policy: hostname resolved and every address judged (loopback
   * refused unless `allowLoopback`; link-local, metadata, unspecified and
   * multicast always refused), the connection pinned to the judged address,
   * hop-by-hop headers and every hub credential stripped, bodies and SSE
   * streamed. Failures answer a typed JSON body: `backend-not-configured`,
   * `backend-timeout`, `backend-unreachable`, `backend-refused-target`.
   */
  proxy(options: AddonDataPlaneProxyOptions): Promise<AddonDataPlaneHandle>
}

export interface AddonDataPlaneProxyOptions {
  /** URL namespace under `/addon/<addonId>/`, as in `serve`. */
  readonly prefix: string
  /** Hub-side auth requirement enforced BEFORE proxying. */
  readonly access: RouteAccess
  /** The upstream base URL (`http(s)://host[:port][/base]`), read on EVERY
   *  request so a settings change applies at once; `null` = not configured. */
  readonly target: () => string | null
  /** Permit a loopback upstream. Default `false`: the addon runs on the hub's
   *  host, and loopback there is the hub's own services. */
  readonly allowLoopback?: boolean
  /** Close an upstream connection that moves no bytes for this long. Default 120 s. */
  readonly idleTimeoutMs?: number
  /** See {@link AddonDataPlaneServeOptions.feature}. */
  readonly feature?: string
  /** See {@link AddonDataPlaneServeOptions.deviceExtension}. */
  readonly deviceExtension?: boolean
  /** See {@link DataPlaneDeviceGate}. */
  readonly deviceGate?: DataPlaneDeviceGate
}

export type UpstreamProxyErrorCode =
  | 'backend-not-configured'
  | 'backend-timeout'
  | 'backend-unreachable'
  | 'backend-refused-target'

/** A data-plane request handler — the REAL Node http req/res. The addon streams
 *  directly (`res.writeHead(...)`, `stream.pipe(res)`); the framework owns only
 *  transport in front of it (auth + reverse-proxy). */
export type DataPlaneHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>

/**
 * The share-view scope kinds a share-link token can carry. The hub mints
 * and validates them (`ShareViewGrantSchema` builds its
 * enum from this list); a data plane names the kinds it ACCEPTS in `share`.
 */
export const SHARE_VIEW_KINDS = ['grid-view', 'events-view'] as const
export type ShareViewKind = (typeof SHARE_VIEW_KINDS)[number]

/**
 * A data-plane WebSocket upgrade handler (D1133) — the REAL Node `upgrade`
 * triple. The facility has already verified the listener secret and rewritten
 * `req.url` relative to the prefix. The handler owns the socket: typically it
 * hands the triple to a `ws` server's `handleUpgrade` or to a child process's
 * own upgrade listener.
 */
export type DataPlaneUpgradeHandler = (
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => void | Promise<void>

/**
 * A socket that serves many cameras and names none in its address (planning#1368). The hub then:
 *
 * - admits it on its TLS listener only (426 `insecure-address` elsewhere, before a ticket is read);
 * - takes a page of another origin with a ticket only, and a client without an origin with an
 *   `Authorization` header or a ticket;
 * - writes who the caller is, the cameras they may watch and the connection's id on the request
 *   (`mediaConnectionStampOf`); the plane MUST judge every request for a camera against them;
 * - judges the open connection again at a bounded interval and calls `end` when the person lost a
 *   camera, signed out, or the credential expired.
 *
 * Refused together with what {@link mediaReachConflict} names.
 */
export interface DataPlaneMediaReachOptions {
  /** End the open connection of this id. `false` when there is none. */
  readonly end: (connectionId: string, reason: HubConnectionEnd) => boolean
  /**
   * The same connection over a WebRTC data channel. The request is stamped like an upgrade and its
   * body is the client's offer. The handler answers 200, `CONNECTION_ANSWER_TYPE` and one line
   * `{"answer": "<sdp>"}`, and ends the response when the connection is over. The hub ends the
   * connection by closing the request. Any other status carries `{"reason": "<code>"}`.
   */
  readonly offer?: DataPlaneHandler
}

/** The WebSocket half of a serve call: declared together or not at all. */
export type AddonDataPlaneWebSocketOptions =
  | {
      readonly websocket?: undefined
      readonly upgrade?: undefined
      readonly mediaReach?: undefined
    }
  | {
      /** Carry WebSocket upgrades for this prefix (hub-local addons only, D1133). */
      readonly websocket: true
      /** Receives every upgrade the hub admitted under the same access rules as the HTTP. */
      readonly upgrade: DataPlaneUpgradeHandler
      /** See {@link DataPlaneMediaReachOptions}. */
      readonly mediaReach?: DataPlaneMediaReachOptions
    }

/**
 * A per-device gate the HUB runs on every request of a plane, over and above its `access` tier.
 * `'live-media'`: the first path segment after the prefix names a device (`/<deviceId>` or
 * `/<deviceId>.jpg`), and the caller must pass EXACTLY the check a WebRTC live view runs
 * (`webrtcSession.createSession` on that device) — a credential that cannot watch a camera
 * cannot be served its pictures either. A refusal and an unknown device answer the same 404.
 * `'talk'` is the same gate with a different question: `intercom.startTalkSession` (the
 * `create` access on that device), so a credential that may not talk through a camera is never
 * let near its speaker. A gated plane is never `public`: there is no principal to check.
 *
 * The recorded-media gates ask the question of the API method that serves the same media:
 * - `'recording'` (footage and stills) and `'videoclips'` (a camera's own clips): the device is
 *   the first path segment, as above. A refusal is a 403 with {@link CAMERA_NOT_ALLOWED_REASON},
 *   the same for a camera that does not exist.
 * - `'event-media'` (detection pictures) and `'recording-export'` (finished exports): the address
 *   names a row and not a camera, so the handler names the row's camera in
 *   {@link MEDIA_DEVICE_HEADER} and the hub decides before relaying the first byte. A refusal is
 *   the 404 of an unknown row.
 */
export const DATA_PLANE_DEVICE_GATES = [
  'live-media',
  'talk',
  'recording',
  'videoclips',
  'event-media',
  'recording-export',
] as const
export type DataPlaneDeviceGate = (typeof DATA_PLANE_DEVICE_GATES)[number]

/** The gates judged on the answer: the handler names the camera, the hub decides. */
export type AnswerJudgedGate = Extract<DataPlaneDeviceGate, 'event-media' | 'recording-export'>

/** Whether the hub learns the camera of this gate from the answer and not from the address. */
export function isAnswerJudgedGate(gate: DataPlaneDeviceGate): gate is AnswerJudgedGate {
  return gate === 'event-media' || gate === 'recording-export'
}

export interface AddonDataPlaneServeBase {
  /** URL namespace under `/addon/<addonId>/`, e.g. `'playback'`. A request's
   *  remaining path after the prefix reaches the handler verbatim (the handler
   *  sees `req.url` = `/<rest>`). */
  readonly prefix: string
  /** Hub-side auth requirement enforced BEFORE proxying. Same semantics as an
   *  `addon-routes` route's `access`. */
  readonly access: RouteAccess
  /** The addon's request handler — real `IncomingMessage`/`ServerResponse`. */
  readonly handler: DataPlaneHandler
  /**
   * Share-token scope kinds this plane serves. ABSENT means a share-link
   * token is refused here (403), whatever `access` says: a share link is a
   * bearer credential for one view of a few devices, not a session, and a
   * plane that never read the scope headers would serve every device to it.
   * A plane that opts in receives `x-dominevo-share-kind` and
   * `x-dominevo-share-devices` (comma-separated device ids) set by the hub —
   * never by the client — and MUST refuse a device outside that list.
   */
  readonly share?: readonly ShareViewKind[]
  /**
   * The feature (planning#921) a person needs on an `authenticated` plane.
   * Absent: only an admin passes it.
   */
  readonly feature?: string
  /**
   * The plane serves a native extension's device credential (planning#1285). ABSENT
   * means such a token is refused here, whatever `access` says. A plane that opts in
   * receives `x-dominevo-device-binding` (the personal deviceId) and the caller headers,
   * set by the hub, and MUST decide what the token may read from them.
   */
  readonly deviceExtension?: boolean
  /**
   * The handler reads the home as the person asking, while their request runs: the hub sends a
   * ticket with the request ({@link CALLER_TICKET_HEADER}). Without this no ticket is made.
   */
  readonly actsForPerson?: boolean
  /** See {@link DataPlaneDeviceGate}. Refused together with `access: 'public'`. */
  readonly deviceGate?: DataPlaneDeviceGate
  /**
   * The endpoint serves HTML meant to be framed by the hub's own pages. A data
   * plane reply bypasses the D425 frame policy, so the hub drops the upstream
   * `X-Frame-Options` and CSP `frame-ancestors` and sets `frame-ancestors
   * 'self'` itself (D1133).
   */
  readonly frameable?: boolean
}

export type AddonDataPlaneServeOptions = AddonDataPlaneServeBase & AddonDataPlaneWebSocketOptions

export interface AddonDataPlaneHandle {
  /** Internal localhost base URL the hub proxies to (diagnostics/logging). */
  readonly baseUrl: string
  /** The prefix this handle serves. */
  readonly prefix: string
  /** Stop the listener for this prefix and deregister it from the hub. */
  dispose(): Promise<void>
}

/**
 * Serializable descriptor the hub pulls from the addon (over the UDS `data-planes`
 * call, mirroring `routes`) to set up its reverse-proxy. The `secret` is a
 * per-listener shared token the hub injects on every proxied request and the
 * addon's framework wrapper checks — so only the hub can reach the `127.0.0.1`
 * listener. It travels ONLY over the trusted hub↔addon channel, never to a client.
 */
export interface AddonDataPlaneEndpoint {
  readonly prefix: string
  readonly access: RouteAccess
  /** `http://127.0.0.1:<port>` for a hub-local addon; the agent's reachable
   *  origin for a remote node. */
  readonly baseUrl: string
  readonly secret: string
  /** See {@link AddonDataPlaneServeOptions.share}. */
  readonly share?: readonly ShareViewKind[]
  /** See {@link AddonDataPlaneServeOptions.feature}. */
  readonly feature?: string
  /** The endpoint carries WebSocket upgrades (D1133). */
  readonly websocket?: boolean
  /** See {@link AddonDataPlaneServeOptions.frameable}. */
  readonly frameable?: boolean
  /** See {@link AddonDataPlaneServeOptions.deviceExtension}. */
  readonly deviceExtension?: boolean
  /** See {@link AddonDataPlaneServeOptions.actsForPerson}. */
  readonly actsForPerson?: boolean
  /** See {@link AddonDataPlaneServeOptions.deviceGate}. */
  readonly deviceGate?: DataPlaneDeviceGate
  /** The endpoint is one of {@link DataPlaneMediaReachOptions}. */
  readonly mediaReach?: boolean
}

/**
 * What a plane may not declare beside `mediaReach`, or `null`. The stamp is one person's cameras: a
 * public plane has no person, a share link and a device credential are not one, and a device gate
 * wants a camera in the address.
 */
export function mediaReachConflict(plane: {
  readonly access: RouteAccess
  readonly share?: readonly ShareViewKind[]
  readonly deviceExtension?: boolean
  readonly deviceGate?: DataPlaneDeviceGate
}): string | null {
  if (plane.access === 'public') return "access 'public'"
  if (plane.share !== undefined) return 'share'
  if (plane.deviceExtension === true) return 'deviceExtension'
  return plane.deviceGate !== undefined ? 'deviceGate' : null
}
