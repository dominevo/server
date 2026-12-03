/**
 * Storage of egress routes: one record kind, `egress-routes`, owned by `local-network` (D901).
 *
 * A route's `privateKey` and `password` are keychain-backed fields (`.meta({ secret: true })`): the
 * records facade writes the value to the keychain FIRST and the row only ever holds a marker
 * (D878, D879). The ref is `secret://local-network/row/records:egress-routes/<id>/<field>`. A
 * kind is readable by its owner from any node, so an agent's runner reads the same rows the hub
 * wrote and resolves the secrets of the routes it runs.
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  type DefinedRecordKind,
  defineRecordKinds,
  type RecordKindHandle,
  type RecordRow,
  type RecordsAccess,
  RecordSecretUnavailableError,
  REDACTED_SECRET,
  type Route,
  type RouteInput,
  RouteKindConfigSchema,
  type RouteView,
} from '@dominevo/types'

export interface EgressRouteBody {
  readonly name: string
  readonly nodeId: string
  readonly purposesNote?: string | undefined
  readonly externalKey?: string | undefined
  readonly kind: 'vpn-wireguard' | 'proxy' | 'home' | 'direct'
  readonly config: Record<string, unknown>
  readonly createdAt: number
  /** Keychain-backed: the row holds a marker, never the key. */
  readonly privateKey?: string | undefined
  /** Keychain-backed: the row holds a marker, never the password. */
  readonly password?: string | undefined
}

const EgressRouteBodySchema: z.ZodType<EgressRouteBody> = z.object({
  name: z.string(),
  nodeId: z.string(),
  purposesNote: z.string().optional(),
  /** The consumer's own key of a route it imported; makes an import idempotent. */
  externalKey: z.string().optional(),
  kind: z.enum(['vpn-wireguard', 'proxy', 'home', 'direct']),
  config: z.record(z.string(), z.unknown()),
  createdAt: z.number(),
  privateKey: z.string().optional().meta({ secret: true }),
  password: z.string().optional().meta({ secret: true }),
})

export const egressRecordKinds: {
  readonly 'egress-routes': DefinedRecordKind<typeof EgressRouteBodySchema>
} = defineRecordKinds({
  'egress-routes': {
    schema: EgressRouteBodySchema,
    class: 'config',
    writeTrigger:
      'an operator saves a route on the Network page (or a consumer imports one); the id is the route id, so a save replaces',
    device: 'none',
    at: 'none',
    retention: {
      none: 'a row goes only when the operator deletes the route; bounded by the routes an operator defines',
    },
  },
})

/** The secrets could not be stored: refused, never written as plaintext. */
export class RouteSecretStorageUnavailableError extends Error {
  constructor(
    readonly routeId: string,
    reason: string,
  ) {
    super(
      `the secrets of route "${routeId}" cannot be stored: ${reason}. ` +
        'Unlock the keychain (System -> Secrets) and save again.',
    )
    this.name = 'RouteSecretStorageUnavailableError'
  }
}

/** A route row the controller can run: the route, its secrets (when served) and the row revision. */
export interface StoredRoute {
  readonly route: Route
  readonly rev: number
  readonly privateKey: string | null
  readonly password: string | null
  /** Why a stored secret is unusable right now (keychain locked), else `null`. */
  readonly lock: string | null
  readonly secretsSet: {
    readonly privateKey: boolean
    readonly password: boolean
  }
  readonly externalKey: string | null
}

const PAGE = 500

/** A stored row that no longer parses: its id and why (the field paths, never the values). */
export interface SkippedRoute {
  readonly id: string
  readonly reason: string
}

type ParsedRoute = { readonly route: Route } | { readonly skipped: SkippedRoute }

function toRoute(row: RecordRow<EgressRouteBody>): ParsedRoute {
  const kind = RouteKindConfigSchema.safeParse({
    kind: row.data.kind,
    config: row.data.config,
  })
  if (!kind.success) {
    const fields = [...new Set(kind.error.issues.map((i) => i.path.join('.') || 'config'))]
    return {
      skipped: {
        id: row.id,
        reason: `the stored ${row.data.kind} configuration does not parse (${fields.join(', ')})`,
      },
    }
  }
  return {
    route: {
      id: row.id,
      name: row.data.name,
      nodeId: row.data.nodeId,
      ...(row.data.purposesNote === undefined ? {} : { purposesNote: row.data.purposesNote }),
      createdAt: row.data.createdAt,
      updatedAt: row.updatedAt,
      ...kind.data,
    },
  }
}

type ServedRow = { readonly stored: StoredRoute } | { readonly skipped: SkippedRoute }

export class RouteStore {
  constructor(private readonly kind: RecordKindHandle<EgressRouteBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): RouteStore {
    return new RouteStore(records.kind(egressRecordKinds['egress-routes']))
  }

  private async rows(): Promise<RecordRow<EgressRouteBody>[]> {
    const out: RecordRow<EgressRouteBody>[] = []
    let cursor: string | undefined
    for (let page = 0; page < 100; page += 1) {
      const answer = await this.kind.query({
        limit: PAGE,
        ...(cursor === undefined ? {} : { cursor }),
      })
      out.push(...answer.records)
      if (answer.nextCursor === null) return out
      cursor = answer.nextCursor
    }
    throw new Error('the egress-routes kind holds more rows than expected')
  }

  private async serve(row: RecordRow<EgressRouteBody>): Promise<ServedRow> {
    const parsed = toRoute(row)
    if ('skipped' in parsed) return parsed
    const route = parsed.route
    const hasKey = row.data.privateKey !== undefined
    const hasPassword = row.data.password !== undefined
    let served = row
    let lock: string | null = null
    if (hasKey || hasPassword) {
      try {
        served = (await this.kind.getResolved(row.id)) ?? row
      } catch (err: unknown) {
        if (!(err instanceof RecordSecretUnavailableError)) throw err
        lock = err.message
      }
    }
    return {
      stored: {
        route,
        rev: row.rev,
        privateKey: lock === null ? (served.data.privateKey ?? null) : null,
        password: lock === null ? (served.data.password ?? null) : null,
        lock,
        secretsSet: { privateKey: hasKey, password: hasPassword },
        externalKey: row.data.externalKey ?? null,
      },
    }
  }

  /** Every stored route, secrets resolved where the keychain serves them. A read that fails THROWS. */
  async list(): Promise<StoredRoute[]> {
    return (await this.listDetailed()).routes
  }

  /** Like `list`, and also the rows that stopped parsing (the caller says so, never silently). */
  async listDetailed(): Promise<{
    routes: StoredRoute[]
    skipped: SkippedRoute[]
  }> {
    const served = await Promise.all((await this.rows()).map((row) => this.serve(row)))
    return {
      routes: served.flatMap((r) => ('stored' in r ? [r.stored] : [])),
      skipped: served.flatMap((r) => ('skipped' in r ? [r.skipped] : [])),
    }
  }

  async get(id: string): Promise<StoredRoute | null> {
    const row = await this.kind.get(id)
    if (row === null) return null
    const served = await this.serve(row)
    return 'stored' in served ? served.stored : null
  }

  /** The route imported under `externalKey`, if any. */
  async findByExternalKey(externalKey: string): Promise<string | null> {
    const hit = (await this.rows()).find((row) => row.data.externalKey === externalKey)
    return hit?.id ?? null
  }

  /**
   * Save a route. A secret value sets it, `null` clears it, absence keeps what is stored. Secrets
   * go to the keychain first; a locked keychain refuses the whole save.
   */
  async upsert(input: RouteInput, opts: { readonly externalKey?: string } = {}): Promise<string> {
    const id = input.id ?? randomUUID()
    const stored = input.id === undefined ? null : await this.kind.get(id)
    const secretFor = (
      field: 'privateKey' | 'password',
    ): { readonly [k in 'privateKey' | 'password']?: string } => {
      const given = input.secrets?.[field]
      if (typeof given === 'string') return { [field]: given }
      if (given === undefined && stored?.data[field] !== undefined)
        return { [field]: REDACTED_SECRET }
      return {}
    }
    const keepExternal = opts.externalKey ?? stored?.data.externalKey
    const body: EgressRouteBody = {
      name: input.name,
      nodeId: input.nodeId,
      ...(input.purposesNote === undefined || input.purposesNote === ''
        ? {}
        : { purposesNote: input.purposesNote }),
      ...(keepExternal === undefined ? {} : { externalKey: keepExternal }),
      kind: input.kind,
      config: { ...input.config },
      createdAt: stored?.data.createdAt ?? Date.now(),
      ...secretFor('privateKey'),
      ...secretFor('password'),
    }
    try {
      await this.kind.put({ id, data: body })
    } catch (err: unknown) {
      if (err instanceof RecordSecretUnavailableError)
        throw new RouteSecretStorageUnavailableError(id, err.message)
      throw err
    }
    return id
  }

  async delete(id: string): Promise<boolean> {
    return this.kind.delete(id)
  }
}

/** The operator's view of a stored route, before a runtime and the users are attached. */
export function viewOf(
  stored: StoredRoute,
  extra: Pick<RouteView, 'runtime' | 'usedBy'>,
): RouteView {
  return { ...stored.route, secretsSet: stored.secretsSet, ...extra }
}
