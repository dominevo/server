import type { TokenScope } from './scoped-token.js'

/**
 * Who a route or data plane admits (planning#857):
 * - `public`: no hub check, the addon authenticates the request itself;
 * - `viewer`: ANY person session, a non-admin viewer's included. Declare it on
 *   every route a client app reaches with its own login (media, thumbnails,
 *   clips, anything a cap output stamps as a URL);
 * - `authenticated`: an admin session, or a non-person principal (a token or an
 *   agent) holding the scope. A non-admin person session is refused;
 * - `admin`: an admin only.
 */
export type RouteAccess = 'public' | 'viewer' | 'authenticated' | 'admin'

/**
 * Request object passed to addon route handlers.
 */
export interface AddonHttpRequest {
  readonly params: Record<string, string>
  readonly query: Record<string, string>
  readonly body: unknown
  readonly headers: Record<string, string>
  /**
   * The integration instance the request addresses, on a route declared
   * `perInstance`. A path with no instance segment names the default instance,
   * whose id is the addon id. Absent on every other route.
   */
  readonly instanceId?: string
  /** Populated for 'authenticated' and 'admin' routes */
  readonly user?: {
    readonly id: string
    readonly username: string
    readonly isAdmin: boolean
  }
  /** Populated when request uses a scoped token */
  readonly scopedToken?: {
    readonly id: string
    readonly userId: string
    readonly scopes: TokenScope[]
  }
}

/**
 * Reply object for addon route handlers. Method names mirror Fastify's
 * `FastifyReply` surface so addons that already think in Fastify terms
 * don't need to relearn — `status`/`code` are aliases, both work.
 */
export interface AddonHttpReply {
  status(code: number): AddonHttpReply
  /** Alias for `status(code)` — matches Fastify's reply.code(n). */
  code(code: number): AddonHttpReply
  send(data: unknown): void
  redirect(url: string): void
  header(name: string, value: string): AddonHttpReply
  /** Set the Content-Type header — matches Fastify's reply.type(mime). */
  type(mime: string): AddonHttpReply
}

/**
 * A single HTTP route registered by an addon.
 */
/**
 * Per-client-IP limiting the HUB applies before a route's handler runs.
 * `'auth'` — a public sign-in leg (an IdP start or callback): 30 per minute
 * per client address. The address is the real client behind a trusted proxy.
 */
export type RouteRateLimit = 'auth'

export interface IAddonHttpRoute {
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  readonly path: string
  readonly access: RouteAccess
  /**
   * The feature (planning#921) a person needs on an `authenticated` route.
   * Absent: only an admin passes it.
   */
  readonly feature?: string
  readonly description?: string
  readonly rateLimit?: RouteRateLimit
  /**
   * The route exists once per integration instance of the addon. The hub then
   * serves it at `/addon/<addonId>/instances/<instanceId>/<path>` as well as at
   * `/addon/<addonId>/<path>` (the default instance), and the handler reads
   * which one from `request.instanceId`.
   */
  readonly perInstance?: boolean
  readonly handler: (request: AddonHttpRequest, reply: AddonHttpReply) => Promise<void>
}

/**
 * Provider interface for addons that expose HTTP endpoints.
 */
export interface IAddonRouteProvider {
  readonly id: string
  getRoutes(): IAddonHttpRoute[]
}
