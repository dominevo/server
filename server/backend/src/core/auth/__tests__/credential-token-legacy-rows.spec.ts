/**
 * A credential-token row written by the retired `POST controls/<dlv>` carries a
 * `share-view` grant of kind `controls-view`, which `SHARE_VIEW_KINDS` no longer
 * lists (planning#1438). The records engine does NOT validate on read (it casts),
 * so the row comes back as stored and `auth.listTokens`' output schema
 * (`TokenSummarySchema`) is what would throw on it. The hub retires such rows at
 * boot (no back-compat): the row is deleted and nothing reads it.
 *
 * Disarm: make `retireControlsViewRows` return 0 without deleting → the retire rows fail;
 * delete every row failing the schema instead → the survival row fails.
 */
import { makeInMemoryRecords, type IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { TokenSummarySchema } from '../../../api/core/auth-tokens.procedures.js'
import { CredentialTokenService } from '../credential-token.service.js'
import { coreAuthRecordKinds } from '../record-kinds.js'

const DAY_MS = 86_400_000

async function setupWithLegacyRow() {
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  let lastJti = ''
  const warnings: string[] = []
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message: string) => {
      warnings.push(message)
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  const tokens = new CredentialTokenService(
    {
      signCredentialToken: (claims) => {
        lastJti = claims.jti
        return 'signed'
      },
    },
    logger,
  )
  tokens.bindKind(() => kind)
  const mint = async (label: string) => {
    const minted = await tokens.mint({
      subjectId: 'u-alice',
      createdBy: 'u-alice',
      label,
      scopes: ['*'],
      expiresAt: Date.now() + DAY_MS,
    })
    return { id: minted.record.id, jti: lastJti }
  }
  const good = await mint('good')
  const legacy = await mint('legacy')
  const row = await kind.get(legacy.id)
  if (row === null) throw new Error('minted row missing')
  world.seed('credential-tokens', {
    id: legacy.id,
    data: {
      ...row.data,
      scopes: [{ type: 'share-view', grant: { kind: 'controls-view', deviceIds: [7] } }],
    },
  })
  /** A row that fails the schema for a reason unrelated to the retired kind. */
  const mintBroken = async () => {
    const minted = await mint('broken')
    const stored = await kind.get(minted.id)
    if (stored === null) throw new Error('minted row missing')
    world.seed('credential-tokens', { id: minted.id, data: { ...stored.data, label: 42 } })
    return minted.id
  }
  return { tokens, good, legacy, warnings, mintBroken }
}

describe('a legacy controls-view token row', () => {
  it('the store hands it back unvalidated, and the listing schema is what rejects it', async () => {
    const h = await setupWithLegacyRow()
    const listed = await h.tokens.list()
    expect(listed.map((t) => t.id)).toContain(h.legacy.id)
    expect(TokenSummarySchema.safeParse(listed.find((t) => t.id === h.legacy.id)).success).toBe(false)
  })

  it('boot retirement deletes it: listing parses, the old token is refused, the good one lives', async () => {
    const h = await setupWithLegacyRow()
    expect(await h.tokens.retireControlsViewRows()).toBe(1)
    const listed = await h.tokens.list()
    expect(listed.map((t) => t.id)).toEqual([h.good.id])
    expect(listed.every((t) => TokenSummarySchema.safeParse(t).success)).toBe(true)
    expect(await h.tokens.lookupLive(h.legacy.jti)).toBeNull()
    expect(await h.tokens.lookupLive(h.good.jti)).not.toBeNull()
  })

  it('a row invalid for another reason survives the boot pass, logged with its id', async () => {
    const h = await setupWithLegacyRow()
    const broken = await h.mintBroken()
    expect(await h.tokens.retireControlsViewRows()).toBe(1)
    expect((await h.tokens.list()).map((t) => t.id)).toContain(broken)
    expect(h.warnings.some((w) => w.includes(broken) && w.includes('left in place'))).toBe(true)
  })

  it('retirement logs the id it removed', async () => {
    const h = await setupWithLegacyRow()
    await h.tokens.retireControlsViewRows()
    expect(h.warnings).toHaveLength(1)
    expect(h.warnings[0]).toContain(h.legacy.id)
  })
})
