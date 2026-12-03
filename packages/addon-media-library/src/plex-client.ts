import { z } from 'zod'

/**
 * A read-only client for a Plex Media Server and plex.tv. Every request is bounded by a timeout and
 * carries the token in the `X-Plex-Token` header only — never in a URL, a log line or an error.
 *
 * Endpoints (checked against the open-source python-plexapi client, `plexapi/myplex.py`):
 *  - PMS  GET /identity                              machineIdentifier
 *  - PMS  GET /library/sections                      the libraries (JSON)
 *  - PMS  GET /library/sections/{key}/all?type=1|2|4 movies / shows / episodes, `includeGuids=1`, paged
 *  - plex.tv GET /api/v2/user                        the token owner (JSON)
 *  - plex.tv GET /api/home/users                     Plex Home members (XML)
 *  - plex.tv GET /api/servers/{machineId}/shared_servers   per-user `accessToken` for this server (XML)
 *  - plex.tv POST /api/home/users/{id}/switch        a Home member's own token, `authenticationToken` (XML)
 */

export const PLEX_TIMEOUT_MS = 20_000
export const PLEX_PAGE_SIZE = 500
const MAX_PAGES = 400
const PLEX_TV = 'https://plex.tv'

export interface PlexHttpRequest {
  readonly url: string
  readonly method: 'GET' | 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly timeoutMs: number
}
export interface PlexHttpResponse {
  readonly status: number
  readonly body: string
}
export type PlexHttp = (request: PlexHttpRequest) => Promise<PlexHttpResponse>

/** The largest page a Plex server may send: more is refused rather than held in memory. */
export const PLEX_MAX_BODY_BYTES = 32 * 1024 * 1024

export async function readCapped(response: Response, limit = PLEX_MAX_BODY_BYTES): Promise<string> {
  const tooBig = new Error(`Plex response larger than ${limit} bytes`)
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) throw tooBig
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    size += part.value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw tooBig
    }
    chunks.push(part.value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export const httpPlex: PlexHttp = async (request) => {
  const response = await fetch(request.url, {
    method: request.method,
    headers: { ...request.headers },
    redirect: 'error',
    signal: AbortSignal.timeout(request.timeoutMs),
  })
  return { status: response.status, body: await readCapped(response) }
}

export interface PlexIds {
  readonly tvdbId: number | null
  readonly tmdbId: number | null
  readonly imdbId: string | null
}

export interface PlexMovie {
  readonly ratingKey: string
  readonly title: string
  readonly year: number | null
  readonly ids: PlexIds
  readonly files: readonly string[]
}
export interface PlexShow {
  readonly ratingKey: string
  readonly title: string
  readonly year: number | null
  readonly ids: PlexIds
}
export interface PlexEpisode {
  readonly ratingKey: string
  readonly showRatingKey: string
  readonly showTitle: string
  readonly season: number | null
  readonly episode: number | null
  readonly files: readonly string[]
}
export interface PlexCatalog {
  readonly movies: readonly PlexMovie[]
  readonly shows: readonly PlexShow[]
  readonly episodes: readonly PlexEpisode[]
}

/** One user's place in one movie or episode. `lastViewedAtMs` is `null` when Plex holds none. */
export interface PlexViewState {
  readonly ratingKey: string
  readonly viewCount: number
  readonly viewOffsetMs: number
  readonly lastViewedAtMs: number | null
  readonly durationMs: number
}

export interface PlexUser {
  readonly id: string
  readonly username: string
  readonly title: string
  readonly email: string
  /** The token that reads this user's view state; `null` when none could be obtained. */
  readonly token: string | null
  readonly skipReason: string | null
}

export interface PlexClientSettings {
  readonly baseUrl: string
  readonly token: string
}

const NO_IDS: PlexIds = { tvdbId: null, tmdbId: null, imdbId: null }

/** `tmdb://12`, `imdb://tt1`, `tvdb://5` and the legacy agent forms; anything else is ignored. */
export function parsePlexGuids(guids: readonly string[]): PlexIds {
  let ids = NO_IDS
  for (const guid of guids) {
    const match =
      /^(?:com\.plexapp\.agents\.)?(tmdb|themoviedb|imdb|tvdb|thetvdb):\/\/([A-Za-z0-9]+)/.exec(
        guid,
      )
    const kind = match?.[1]
    const value = match?.[2]
    if (kind === undefined || value === undefined) continue
    if (kind === 'imdb') {
      if (/^tt\d{1,12}$/.test(value) && ids.imdbId === null) ids = { ...ids, imdbId: value }
    } else if (/^\d{1,10}$/.test(value)) {
      const id = Number(value)
      if ((kind === 'tmdb' || kind === 'themoviedb') && ids.tmdbId === null)
        ids = { ...ids, tmdbId: id }
      else if ((kind === 'tvdb' || kind === 'thetvdb') && ids.tvdbId === null)
        ids = { ...ids, tvdbId: id }
    }
  }
  return ids
}

const text = z.union([z.string(), z.number()]).transform(String)
const MetadataSchema = z.object({
  ratingKey: text,
  title: z.string().optional(),
  year: z.number().optional(),
  viewCount: z.number().optional(),
  viewOffset: z.number().optional(),
  lastViewedAt: z.number().optional(),
  duration: z.number().optional(),
  index: z.number().optional(),
  parentIndex: z.number().optional(),
  grandparentRatingKey: text.optional(),
  grandparentTitle: z.string().optional(),
  Guid: z.array(z.object({ id: z.string() })).optional(),
  Media: z
    .array(
      z.object({
        Part: z.array(z.object({ file: z.string().optional() })).optional(),
      }),
    )
    .optional(),
})
type Metadata = z.infer<typeof MetadataSchema>
const PageSchema = z.object({
  MediaContainer: z.object({
    size: z.number().optional(),
    totalSize: z.number().optional(),
    Metadata: z.array(MetadataSchema).optional(),
  }),
})
const SectionsSchema = z.object({
  MediaContainer: z.object({
    Directory: z.array(z.object({ key: text, type: z.string() })).optional(),
  }),
})
const IdentitySchema = z.object({
  MediaContainer: z.object({ machineIdentifier: z.string() }),
})
const OwnerSchema = z.object({
  id: text,
  username: z.string().nullish(),
  title: z.string().nullish(),
  email: z.string().nullish(),
})

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
}

/** The attributes of every `<tag ...>` in `xml`. plex.tv answers its v1 endpoints in XML. */
export function xmlTags(xml: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = []
  const open = new RegExp(`<${tag}\\s([^>]*?)/?>`, 'g')
  for (const found of xml.matchAll(open)) {
    const attributes: Record<string, string> = {}
    for (const pair of (found[1] ?? '').matchAll(/([\w:-]+)="([^"]*)"/g)) {
      const name = pair[1]
      if (name !== undefined) {
        attributes[name] = (pair[2] ?? '').replace(
          /&(?:amp|quot|apos|#39|lt|gt);/g,
          (e) => ENTITIES[e] ?? e,
        )
      }
    }
    out.push(attributes)
  }
  return out
}

export class PlexError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlexError'
  }
}

export class PlexClient {
  /** Every token this client has seen: scrubbed out of any message it raises. */
  private readonly secrets = new Set<string>()

  constructor(
    private readonly settings: PlexClientSettings,
    private readonly http: PlexHttp = httpPlex,
    private readonly plexTv: string = PLEX_TV,
    private readonly pageSize: number = PLEX_PAGE_SIZE,
  ) {
    this.secrets.add(settings.token)
  }

  private scrub(message: string): string {
    let out = message
    for (const secret of this.secrets) if (secret !== '') out = out.split(secret).join('***')
    return out
  }

  private async call(
    what: string,
    url: string,
    token: string,
    options: { readonly method?: 'GET' | 'POST'; readonly json: boolean },
  ): Promise<string> {
    this.secrets.add(token)
    let response: PlexHttpResponse
    try {
      response = await this.http({
        url,
        method: options.method ?? 'GET',
        headers: {
          Accept: options.json ? 'application/json' : 'application/xml',
          'X-Plex-Token': token,
          'X-Plex-Client-Identifier': 'dominevo-media-library',
          'X-Plex-Product': 'Dominevo',
        },
        timeoutMs: PLEX_TIMEOUT_MS,
      })
    } catch (error) {
      throw new PlexError(
        this.scrub(`${what}: ${error instanceof Error ? error.message : String(error)}`),
      )
    }
    if (response.status < 200 || response.status >= 300) {
      throw new PlexError(`${what}: HTTP ${response.status}`)
    }
    return response.body
  }

  private async json<S extends z.ZodType>(
    what: string,
    url: string,
    token: string,
    schema: S,
  ): Promise<z.infer<S>> {
    const body = await this.call(what, url, token, { json: true })
    try {
      return schema.parse(JSON.parse(body))
    } catch {
      throw new PlexError(`${what}: unexpected answer`)
    }
  }

  async machineIdentifier(): Promise<string> {
    const { baseUrl, token } = this.settings
    const answer = await this.json('identity', `${baseUrl}/identity`, token, IdentitySchema)
    return answer.MediaContainer.machineIdentifier
  }

  private async pages(
    what: string,
    path: string,
    token: string,
    withGuids: boolean,
  ): Promise<Metadata[]> {
    const out: Metadata[] = []
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url =
        `${this.settings.baseUrl}${path}` +
        `${path.includes('?') ? '&' : '?'}includeGuids=${withGuids ? 1 : 0}` +
        `&X-Plex-Container-Start=${page * this.pageSize}&X-Plex-Container-Size=${this.pageSize}`
      const answer = await this.json(what, url, token, PageSchema)
      const rows = answer.MediaContainer.Metadata ?? []
      out.push(...rows)
      const total = answer.MediaContainer.totalSize
      if (rows.length === 0 || (total !== undefined && out.length >= total)) break
    }
    return out
  }

  private async sections(token: string): Promise<{ movie: string[]; show: string[] }> {
    const answer = await this.json(
      'library sections',
      `${this.settings.baseUrl}/library/sections`,
      token,
      SectionsSchema,
    )
    const dirs = answer.MediaContainer.Directory ?? []
    return {
      movie: dirs.filter((d) => d.type === 'movie').map((d) => d.key),
      show: dirs.filter((d) => d.type === 'show').map((d) => d.key),
    }
  }

  /** The whole library with the ids Plex holds, read with the server owner's token. */
  async catalog(): Promise<PlexCatalog> {
    const { token } = this.settings
    const sections = await this.sections(token)
    const filesOf = (row: Metadata): string[] =>
      (row.Media ?? []).flatMap((media) =>
        (media.Part ?? []).flatMap((part) => (part.file === undefined ? [] : [part.file])),
      )
    const guidsOf = (row: Metadata): PlexIds => parsePlexGuids((row.Guid ?? []).map((g) => g.id))
    const movies: PlexMovie[] = []
    const shows: PlexShow[] = []
    const episodes: PlexEpisode[] = []
    for (const key of sections.movie) {
      for (const row of await this.pages(
        'movies',
        `/library/sections/${key}/all?type=1`,
        token,
        true,
      )) {
        movies.push({
          ratingKey: row.ratingKey,
          title: row.title ?? '',
          year: row.year ?? null,
          ids: guidsOf(row),
          files: filesOf(row),
        })
      }
    }
    for (const key of sections.show) {
      for (const row of await this.pages(
        'shows',
        `/library/sections/${key}/all?type=2`,
        token,
        true,
      )) {
        shows.push({
          ratingKey: row.ratingKey,
          title: row.title ?? '',
          year: row.year ?? null,
          ids: guidsOf(row),
        })
      }
      for (const row of await this.pages(
        'episodes',
        `/library/sections/${key}/all?type=4`,
        token,
        false,
      )) {
        episodes.push({
          ratingKey: row.ratingKey,
          showRatingKey: row.grandparentRatingKey ?? '',
          showTitle: row.grandparentTitle ?? '',
          season: row.parentIndex ?? null,
          episode: row.index ?? null,
          files: filesOf(row),
        })
      }
    }
    return { movies, shows, episodes }
  }

  /** What one user has watched or started, by rating key (rating keys are the server's, shared by all users). */
  async viewStates(userToken: string): Promise<PlexViewState[]> {
    const sections = await this.sections(userToken)
    const out: PlexViewState[] = []
    const take = (rows: readonly Metadata[]): void => {
      for (const row of rows) {
        const viewCount = row.viewCount ?? 0
        const viewOffsetMs = row.viewOffset ?? 0
        if (viewCount <= 0 && viewOffsetMs <= 0) continue
        out.push({
          ratingKey: row.ratingKey,
          viewCount,
          viewOffsetMs,
          lastViewedAtMs: row.lastViewedAt === undefined ? null : row.lastViewedAt * 1000,
          durationMs: row.duration ?? 0,
        })
      }
    }
    for (const key of sections.movie) {
      take(
        await this.pages('movie states', `/library/sections/${key}/all?type=1`, userToken, false),
      )
    }
    for (const key of sections.show) {
      take(
        await this.pages('episode states', `/library/sections/${key}/all?type=4`, userToken, false),
      )
    }
    return out
  }

  /** Everyone with access to this server, each with the token that reads their state, or the reason there is none. */
  async users(): Promise<PlexUser[]> {
    const { token } = this.settings
    const machineId = await this.machineIdentifier()
    const owner = OwnerSchema.parse(
      JSON.parse(
        await this.call('plex.tv account', `${this.plexTv}/api/v2/user`, token, { json: true }),
      ),
    )
    const byId = new Map<
      string,
      {
        username: string
        title: string
        email: string
        inHome: boolean
        protectedByPin: boolean
        shared: string | null
      }
    >()
    const entry = (id: string) =>
      byId.get(id) ?? {
        username: '',
        title: '',
        email: '',
        inHome: false,
        protectedByPin: false,
        shared: null,
      }
    byId.set(owner.id, {
      ...entry(owner.id),
      username: owner.username ?? '',
      title: owner.title ?? owner.username ?? '',
      email: owner.email ?? '',
    })
    const home = await this.call('plex home users', `${this.plexTv}/api/home/users`, token, {
      json: false,
    })
    for (const user of xmlTags(home, 'User')) {
      const id = user['id']
      if (id === undefined) continue
      const known = entry(id)
      byId.set(id, {
        ...known,
        username: user['username'] || known.username,
        title: user['title'] || known.title,
        email: user['email'] || known.email,
        inHome: true,
        protectedByPin: user['protected'] === '1',
      })
    }
    const shared = await this.call(
      'plex shared servers',
      `${this.plexTv}/api/servers/${encodeURIComponent(machineId)}/shared_servers`,
      token,
      { json: false },
    )
    for (const share of xmlTags(shared, 'SharedServer')) {
      const id = share['userID']
      const accessToken = share['accessToken']
      if (id === undefined) continue
      if (accessToken !== undefined) this.secrets.add(accessToken)
      const known = entry(id)
      byId.set(id, {
        ...known,
        username: share['username'] || known.username,
        title: known.title || share['username'] || '',
        email: share['email'] || known.email,
        shared: accessToken ?? null,
      })
    }
    const users: PlexUser[] = []
    for (const [id, user] of byId) {
      const base = {
        id,
        username: user.username,
        title: user.title,
        email: user.email,
      }
      if (id === owner.id) {
        users.push({ ...base, token, skipReason: null })
      } else if (user.shared !== null) {
        users.push({ ...base, token: user.shared, skipReason: null })
      } else if (user.protectedByPin) {
        users.push({
          ...base,
          token: null,
          skipReason: 'Plex Home user protected by a PIN: no token can be obtained',
        })
      } else if (user.inHome) {
        users.push(await this.switched(base, token))
      } else {
        users.push({
          ...base,
          token: null,
          skipReason: 'no access token for this server (not shared with it)',
        })
      }
    }
    return users
  }

  private async switched(
    base: Omit<PlexUser, 'token' | 'skipReason'>,
    token: string,
  ): Promise<PlexUser> {
    try {
      const body = await this.call(
        'plex home switch',
        `${this.plexTv}/api/home/users/${encodeURIComponent(base.id)}/switch`,
        token,
        { method: 'POST', json: false },
      )
      const switched =
        xmlTags(body, 'user')[0]?.['authenticationToken'] ??
        xmlTags(body, 'User')[0]?.['authenticationToken']
      if (switched === undefined || switched === '') {
        return {
          ...base,
          token: null,
          skipReason: 'Plex did not return a token for this Home user',
        }
      }
      this.secrets.add(switched)
      return { ...base, token: switched, skipReason: null }
    } catch (error) {
      return {
        ...base,
        token: null,
        skipReason: this.scrub(
          `Home user switch failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      }
    }
  }
}
