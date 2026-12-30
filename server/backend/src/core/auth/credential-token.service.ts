/**
 * The unified token store (D892).
 *
 * A token is a signed JWT `{ kind: 'credential', sub, jti, scopes }` and one
 * row here: the SHA-256 of its `jti`, its label, its scopes, its ONE expiry,
 * when it was last used and whether it was revoked. The verifier reads the
 * row by `jti` on every request — that is what makes revocation immediate and
 * the expiry slidable (a share link's `extend`). The raw token leaves this
 * service exactly once, in `mint`'s answer; neither it nor the `jti` is ever
 * stored or logged.
 *
 * Rows live in the `core-auth` records (`credential-tokens`), declared by the
 * hub beside the share links. Until that binding happens the store refuses to
 * mint and authenticates nothing — it never falls back to another table.
 */
import * as crypto from 'node:crypto'
import type {
  CredentialRefusalReason,
  CredentialScope,
  IScopedLogger,
  RecordKindHandle,
} from '@dominevo/types'
import { CREDENTIAL_TOKEN_KIND, userError } from '@dominevo/types'
import type { UsageStamp } from '@dominevo/server/system'
import type { VerifiedTokenRow, VerifierTokenRows } from '../../auth/credential-verifier.js'
import {
  coreAuthRecordKinds,
  CredentialTokenBodySchema,
  type CredentialTokenBody,
} from './record-kinds.js'

/** What a token row says about itself — never the hash. */
export interface CredentialTokenRecord {
  readonly id: string
  readonly subjectId: string
  readonly createdBy: string
  readonly label: string
  readonly scopes: readonly CredentialScope[]
  readonly createdAt: number
  /** Epoch ms, or `null` for a never-expiring share link. */
  readonly expiresAt: number | null
  /** The last real use; `null` = never used. */
  readonly lastUsedAt: number | null
  readonly lastUsedFrom: string | null
  readonly lastUsedClient: string | null
  readonly useCount: number
  readonly revokedAt: number | null
  /** The personal device a device credential is bound to, or `null`. */
  readonly deviceBinding: number | null
  /** The id of the token that replaced this one at a rotation, or `null`. */
  readonly supersededBy: string | null
}

export interface MintCredentialTokenInput {
  readonly subjectId: string
  readonly createdBy: string
  readonly label: string
  readonly scopes: readonly CredentialScope[]
  readonly expiresAt: number | null
  /** Bind the token to one personal device (planning#1285). */
  readonly deviceBinding?: number
}

export interface CredentialTokenSigner {
  signCredentialToken(claims: {
    readonly kind: typeof CREDENTIAL_TOKEN_KIND
    readonly sub: string
    readonly jti: string
    readonly scopes: CredentialScope[]
  }): string
}

const DEAD_RETENTION_MS = 30 * 86_400_000
const LABEL_MAX = 80
const PAGE = 1000
const MAX_PAGES = 100

function hashJti(jti: string): string {
  return crypto.createHash('sha256').update(jti).digest('hex')
}

/** Constant-time equality of two hex digests. */
function sameDigest(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function toRecord(id: string, body: CredentialTokenBody): CredentialTokenRecord {
  return {
    id,
    subjectId: body.subjectId,
    createdBy: body.createdBy,
    label: body.label,
    scopes: body.scopes,
    createdAt: body.createdAt,
    expiresAt: body.expiresAt,
    lastUsedAt: body.lastUsedAt ?? null,
    lastUsedFrom: body.lastUsedFrom ?? null,
    lastUsedClient: body.lastUsedClient ?? null,
    useCount: body.useCount ?? 0,
    revokedAt: body.revokedAt ?? null,
    deviceBinding: body.deviceBinding ?? null,
    supersededBy: body.supersededBy ?? null,
  }
}

/** A raw body with a `share-view` scope of the retired `controls-view` kind. */
function holdsControlsViewScope(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false
  const scopes: unknown = Reflect.get(body, 'scopes')
  if (!Array.isArray(scopes)) return false
  return scopes.some((scope: unknown) => {
    if (typeof scope !== 'object' || scope === null) return false
    if (Reflect.get(scope, 'type') !== 'share-view') return false
    const grant: unknown = Reflect.get(scope, 'grant')
    return (
      typeof grant === 'object' && grant !== null && Reflect.get(grant, 'kind') === 'controls-view'
    )
  })
}

export class CredentialTokenService implements VerifierTokenRows {
  private resolveKind: () => RecordKindHandle<CredentialTokenBody> | null = () => null

  private readonly boundListeners = new Set<() => void>()

  constructor(
    private readonly signer: CredentialTokenSigner,
    private readonly logger: IScopedLogger | null = null,
    private readonly now: () => number = Date.now,
  ) {}

  /** Hub wiring after `records.forOwner('core-auth').declare(...)`. */
  bindKind(resolver: () => RecordKindHandle<CredentialTokenBody> | null): void {
    this.resolveKind = resolver
    for (const listener of this.boundListeners) listener()
  }

  private readonly deviceRevokedListeners = new Set<(deviceId: number) => void>()

  /** Call back when a DEVICE credential is revoked, whoever revoked it; returns the unsubscribe. */
  onDeviceTokenRevoked(listener: (deviceId: number) => void): () => void {
    this.deviceRevokedListeners.add(listener)
    return () => this.deviceRevokedListeners.delete(listener)
  }

  /** Call back each time the store is bound; returns the unsubscribe. */
  onBound(listener: () => void): () => void {
    this.boundListeners.add(listener)
    return () => this.boundListeners.delete(listener)
  }

  /** Is the store bound? Until then `list` answers nothing, which is not "no rows". */
  isBound(): boolean {
    return this.resolveKind() !== null
  }

  private kind(): RecordKindHandle<CredentialTokenBody> {
    const kind = this.resolveKind()
    if (kind === null) {
      throw userError('auth.tokens-unavailable', undefined, 'Tokens are not available yet')
    }
    return kind
  }

  /** Issue a token. The raw token is in this answer only. */
  async mint(input: MintCredentialTokenInput): Promise<{
    readonly token: string
    readonly record: CredentialTokenRecord
  }> {
    const label = input.label.trim().slice(0, LABEL_MAX)
    if (label.length === 0) {
      throw userError('auth.token-label-required', undefined, 'A token needs a name')
    }
    const at = this.now()
    if (input.expiresAt !== null && input.expiresAt <= at) {
      throw userError('auth.token-expiry-past', undefined, 'A token must expire in the future')
    }
    const jti = crypto.randomBytes(32).toString('base64url')
    const id = crypto.randomUUID()
    const body: CredentialTokenBody = {
      subjectId: input.subjectId,
      createdBy: input.createdBy,
      label,
      jtiHash: hashJti(jti),
      scopes: [...input.scopes],
      createdAt: at,
      expiresAt: input.expiresAt,
      lastUsedAt: null,
      lastUsedFrom: null,
      lastUsedClient: null,
      useCount: 0,
      revokedAt: null,
      ...(input.deviceBinding !== undefined ? { deviceBinding: input.deviceBinding } : {}),
    }
    const parsed = coreAuthRecordKinds['credential-tokens'].schema.safeParse(body)
    if (!parsed.success) throw new Error(parsed.error.message)
    const kind = this.kind()
    const token = this.signer.signCredentialToken({
      kind: CREDENTIAL_TOKEN_KIND,
      sub: input.subjectId,
      jti,
      scopes: [...input.scopes],
    })
    await kind.put({
      id,
      ...(body.expiresAt !== null ? { expiresAt: body.expiresAt } : {}),
      data: parsed.data,
    })
    this.logger?.info('Token minted', {
      meta: {
        tokenId: id,
        subjectId: input.subjectId,
        label,
        expiresAt: input.expiresAt,
      },
    })
    return { token, record: toRecord(id, parsed.data) }
  }

  /** The live row behind `jti`: unknown, revoked and expired answer `null`. */
  async lookupLive(jti: string): Promise<VerifiedTokenRow | null> {
    const kind = this.resolveKind()
    if (kind === null) return null
    const digest = hashJti(jti)
    const page = await kind.query({ where: { jtiHash: digest }, limit: 1 })
    const row = page.records[0]
    if (row === undefined || !sameDigest(row.data.jtiHash, digest)) return null
    const at = this.now()
    if (row.data.revokedAt !== null && row.data.revokedAt !== undefined) return null
    if (row.data.expiresAt !== null && row.data.expiresAt <= at) return null
    // The use itself is noted by the verifier (the usage recorder, with the
    // request's address and client); this read writes nothing.
    return {
      id: row.id,
      subjectId: row.data.subjectId,
      label: row.data.label,
      scopes: row.data.scopes,
      ...(row.data.deviceBinding !== null && row.data.deviceBinding !== undefined
        ? { deviceBinding: row.data.deviceBinding }
        : {}),
    }
  }

  /**
   * Why the token behind `jti` is not live, for the client to act on: `rotated` (a newer one
   * replaced it), `revoked`, `expired`. `null` when the row is unknown (a plain 401) or live.
   */
  async refusalOf(jti: string): Promise<CredentialRefusalReason | null> {
    const kind = this.resolveKind()
    if (kind === null) return null
    const digest = hashJti(jti)
    const page = await kind.query({ where: { jtiHash: digest }, limit: 1 })
    const row = page.records[0]
    if (row === undefined || !sameDigest(row.data.jtiHash, digest)) return null
    if (row.data.supersededBy !== null && row.data.supersededBy !== undefined) return 'rotated'
    if (row.data.revokedAt !== null && row.data.revokedAt !== undefined) return 'revoked'
    if (row.data.expiresAt !== null && row.data.expiresAt <= this.now()) return 'expired'
    return null
  }

  /** Every token (live or not) bound to one personal device, newest first. */
  async listByDevice(deviceId: number): Promise<readonly CredentialTokenRecord[]> {
    const kind = this.resolveKind()
    if (kind === null) return []
    const answer = await kind.query({
      where: { deviceBinding: deviceId },
      limit: PAGE,
    })
    return answer.records
      .map((row) => toRecord(row.id, row.data))
      .toSorted((a, b) => b.createdAt - a.createdAt)
  }

  /** Revoke every live token bound to `deviceId` (the device was removed). Returns how many. */
  async revokeForDevice(deviceId: number): Promise<number> {
    let revoked = 0
    for (const token of await this.listByDevice(deviceId)) {
      if (token.revokedAt === null && (await this.revoke(token.id))) revoked += 1
    }
    return revoked
  }

  /**
   * Mark `id` as replaced by `by`, and let it die at `graceEndsAt` (a phone mid-flight keeps
   * working until then). From now on the verifier answers `rotated` for it.
   */
  async supersede(id: string, by: string, graceEndsAt: number): Promise<boolean> {
    const row = await this.kind().get(id)
    if (row === null || (row.data.revokedAt !== null && row.data.revokedAt !== undefined)) {
      return false
    }
    const expiresAt =
      row.data.expiresAt === null ? graceEndsAt : Math.min(row.data.expiresAt, graceEndsAt)
    await this.kind().patch(id, { supersededBy: by, expiresAt }, { expiresAt })
    this.logger?.info('Token superseded', {
      meta: { tokenId: id, supersededBy: by },
    })
    return true
  }

  /**
   * Write one use stamp (the usage recorder's sink). ONLY the usage fields,
   * merged into the row as it is when the write lands: a stamp written back
   * from an earlier read could land after a revoke / an expiry move and undo
   * it (security review 2026-10-21). Throws when the write fails, so the
   * recorder retries.
   */
  async applyUsage(id: string, stamp: UsageStamp): Promise<void> {
    const kind = this.resolveKind()
    if (kind === null) return
    const row = await kind.get(id)
    if (row === null) return
    await kind.patch(id, {
      lastUsedAt: Math.max(row.data.lastUsedAt ?? 0, stamp.lastUsedAt),
      lastUsedFrom: stamp.lastUsedFrom ?? row.data.lastUsedFrom ?? null,
      lastUsedClient: stamp.lastUsedClient ?? row.data.lastUsedClient ?? null,
      useCount: (row.data.useCount ?? 0) + stamp.useCount,
    })
  }

  async get(id: string): Promise<CredentialTokenRecord | null> {
    const row = await this.kind().get(id)
    return row === null ? null : toRecord(row.id, row.data)
  }

  /** Every row not yet reaped, newest first; `subjectId` narrows to one user's. */
  async list(subjectId?: string): Promise<readonly CredentialTokenRecord[]> {
    const kind = this.resolveKind()
    if (kind === null) return []
    const out: CredentialTokenRecord[] = []
    let cursor: string | undefined
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await kind.query({
        ...(subjectId === undefined ? {} : { where: { subjectId } }),
        limit: PAGE,
        ...(cursor === undefined ? {} : { cursor }),
      })
      out.push(...answer.records.map((row) => toRecord(row.id, row.data)))
      if (answer.nextCursor === null) return out.toSorted((a, b) => b.createdAt - a.createdAt)
      cursor = answer.nextCursor
    }
    throw new Error('credential-tokens: row count exceeds pagination bound')
  }

  /** Revoke one token now. `false` when unknown or already revoked. */
  async revoke(id: string): Promise<boolean> {
    const row = await this.kind().get(id)
    if (row === null || (row.data.revokedAt !== null && row.data.revokedAt !== undefined)) {
      return false
    }
    await this.kind().patch(id, { revokedAt: this.now() })
    this.logger?.info('Token revoked', {
      meta: { tokenId: id, subjectId: row.data.subjectId },
    })
    const { deviceBinding } = row.data
    if (deviceBinding !== undefined && deviceBinding !== null) {
      for (const listener of this.deviceRevokedListeners) listener(deviceBinding)
    }
    return true
  }

  /** Move a live token's expiry (`null`: never). `null` when not live. */
  async setExpiry(id: string, expiresAt: number | null): Promise<CredentialTokenRecord | null> {
    const row = await this.kind().get(id)
    if (row === null) return null
    const at = this.now()
    const dead =
      (row.data.revokedAt !== null && row.data.revokedAt !== undefined) ||
      (row.data.expiresAt !== null && row.data.expiresAt <= at)
    if (dead || (expiresAt !== null && expiresAt <= at)) return null
    await this.kind().patch(id, { expiresAt }, { expiresAt })
    return toRecord(id, { ...row.data, expiresAt })
  }

  /**
   * Replace the scopes of a live DEVICE credential, and nothing else of its row: the verifier
   * reads the scopes from the row, so the token the device holds keeps working with the new ones.
   * The row is read again here; `false` when it died, was replaced or is not device bound.
   */
  async rescopeDeviceToken(id: string, scopes: readonly CredentialScope[]): Promise<boolean> {
    const row = await this.kind().get(id)
    if (row === null) return false
    const record = toRecord(row.id, row.data)
    const live =
      record.deviceBinding !== null &&
      record.revokedAt === null &&
      record.supersededBy === null &&
      record.expiresAt !== null &&
      record.expiresAt > this.now()
    if (!live) return false
    await this.kind().patch(id, { scopes: [...scopes] })
    this.logger?.info('Device token re-scoped', {
      tags: { deviceId: record.deviceBinding ?? undefined },
      meta: { tokenId: id, before: record.scopes.length, after: scopes.length },
    })
    return true
  }

  /** Revoke every live token of `subjectId` (the user was deleted). */
  async revokeAllFor(subjectId: string): Promise<number> {
    let revoked = 0
    for (const token of await this.list(subjectId)) {
      if (token.revokedAt === null && (await this.revoke(token.id))) revoked += 1
    }
    return revoked
  }

  /**
   * Revoke every live DEVICE credential (a row bound to a personal device) of `subjectId`: the
   * owner signed out everywhere, so a phone's extensions stop with their sessions. Returns how many.
   */
  async revokeDeviceTokensFor(subjectId: string): Promise<number> {
    let revoked = 0
    for (const token of await this.list(subjectId)) {
      if (
        token.deviceBinding !== null &&
        token.revokedAt === null &&
        (await this.revoke(token.id))
      ) {
        revoked += 1
      }
    }
    return revoked
  }

  /**
   * Delete the rows of the retired controls exchange: those holding a `share-view` scope whose
   * grant kind is `controls-view`, found by a narrow structural check on the raw body. The
   * records engine reads unvalidated, so such a row would reach `auth.listTokens`' output schema
   * and break the listing; it grants nothing now. Any OTHER row that fails the schema is left in
   * place and logged with its id: a schema regression must never log out every phone.
   */
  async retireControlsViewRows(): Promise<number> {
    const kind = this.resolveKind()
    if (kind === null) return 0
    let retired = 0
    let cursor: string | undefined
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const answer = await kind.query({ limit: PAGE, ...(cursor === undefined ? {} : { cursor }) })
      for (const row of answer.records) {
        if (holdsControlsViewScope(row.data)) {
          await kind.delete(row.id)
          retired += 1
          this.logger?.warn(
            `Retired token row ${row.id}: it holds the removed controls-view grant`,
            {
              meta: { tokenId: row.id },
            },
          )
          continue
        }
        const parsed = CredentialTokenBodySchema.safeParse(row.data)
        if (!parsed.success) {
          this.logger?.warn(`Token row ${row.id} does not match its schema; left in place`, {
            meta: { tokenId: row.id, issue: parsed.error.issues[0]?.message ?? 'invalid' },
          })
        }
      }
      if (answer.nextCursor === null) return retired
      cursor = answer.nextCursor
    }
    throw new Error('credential-tokens: row count exceeds pagination bound')
  }

  /** Delete rows expired or revoked more than 30 days ago. */
  async reap(): Promise<number> {
    const horizon = this.now() - DEAD_RETENTION_MS
    let deleted = 0
    for (const token of await this.list()) {
      const deadAt = token.revokedAt ?? token.expiresAt
      if (deadAt !== null && deadAt < horizon) {
        await this.kind().delete(token.id)
        deleted += 1
      }
    }
    return deleted
  }
}

/** How often dead token rows are swept: live-view tokens are minted per exchange, not per operator action. */
export const TOKEN_REAP_INTERVAL_MS = 86_400_000

/**
 * Reap once a day. Returns the stop function. The timer never keeps the process
 * alive, and a failed sweep is logged and retried at the next tick: the
 * verifier refuses a dead row anyway, so this is housekeeping, never a gate.
 */
export function startDailyReap(
  service: Pick<CredentialTokenService, 'reap'>,
  logger: IScopedLogger | null,
): () => void {
  const timer = setInterval(() => {
    service.reap().catch((error: unknown) => {
      logger?.warn('Token reap failed', {
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
    })
  }, TOKEN_REAP_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}
