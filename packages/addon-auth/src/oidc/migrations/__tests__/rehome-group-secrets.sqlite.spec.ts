/**
 * An OIDC provider row that came home from the runner group (hub migration, planning#896) still
 * carries a marker filed under the owner `auth`. On the REAL records engine over SQLite and a
 * keychain double: the secret must resolve to its ORIGINAL value through the addon's own owner,
 * the old ref is released only after that, and an unreadable secret refuses before any write.
 */
import {
  createRecordsAccess,
  createSecretsAccess,
  defineAddonMigrations,
  type MigrationOwnerResult,
  type KeychainTransport,
  type MigrationRecordsKindV1,
  type RecordKindHandle,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  makeFakeKeychain,
  makeRecordsWorld,
} from '../../../../../system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { oidcProviderEntryKind, OIDC_PROVIDER_KIND } from '../../oidc-provider-record-kinds.js'
import { legacyProvider } from '../__fixtures__/seed.js'
import { ADDON_MIGRATIONS, REHOME_GROUP_SECRETS_ID } from '../index.js'
import { rawProviderDefinition, rehomePortsOverKind } from '../rehome-ports.js'

const OWNER = 'auth-oidc'
const GROUP = 'auth'
const newRef = (id: string): string =>
  `secret://auth-oidc/row/records%3Aoidc-provider/${id}/clientSecret`
const oldRef = (id: string): string =>
  `secret://auth/row/records%3Aoidc-provider/${id}/clientSecret`

/** The records handle as the migration API serves it: the same calls, one input object each. */
function asMigrationKind(
  handle: RecordKindHandle<Record<string, unknown>>,
): MigrationRecordsKindV1<Record<string, unknown>> {
  const row = (r: {
    id: string
    rev: number
    updatedAt: number
    data: Record<string, unknown>
  }) => ({
    id: r.id,
    deviceId: null,
    at: null,
    expiresAt: null,
    rev: r.rev,
    updatedAt: r.updatedAt,
    data: r.data,
  })
  return {
    get: async ({ id }) => {
      const r = await handle.get(id)
      return r === null ? null : row(r)
    },
    getResolved: async ({ id }) => {
      const r = await handle.getResolved(id)
      return r === null ? null : row(r)
    },
    patch: async ({ id, partial }) => handle.patch(id, partial),
    query: async ({ resolveSecrets, ...rest }) => {
      const page = await handle.query(rest, { resolveSecrets: resolveSecrets === true })
      return { records: page.records.map(row), nextCursor: page.nextCursor }
    },
    put: async () => {
      throw new Error('not used by this migration')
    },
    putMany: async () => {
      throw new Error('not used by this migration')
    },
    delete: async () => {
      throw new Error('not used by this migration')
    },
    deleteWhere: async () => {
      throw new Error('not used by this migration')
    },
  }
}

/** The runner a group member is stamped with on a keychain call (`runnerIdOf`). */
const runnerIdOf = (addonId: string): string => (addonId === OWNER ? GROUP : addonId)

/**
 * The keychain's real ownership rule (`KeychainService.owns`): the caller owns a ref when it IS the
 * ref's owner, or is the runner the owner is grouped under. A forbidden ref throws.
 */
function enforcingKeychain(kc: KeychainTransport, caller: string): KeychainTransport {
  const check = (ref: string): void => {
    const owner = /^secret:\/\/([^/]+)\//.exec(ref)?.[1]
    if (owner === undefined || !(caller === owner || runnerIdOf(owner) === caller)) {
      throw new Error(`keychain forbidden: ${caller} does not own ${ref}`)
    }
  }
  return {
    put: async (input) => {
      check(input.ref)
      return kc.put(input)
    },
    resolve: async (input) => {
      input.refs.forEach(check)
      return kc.resolve(input)
    },
    delete: async (input) => {
      input.refs.forEach(check)
      return kc.delete(input)
    },
    getState: () => kc.getState(),
  }
}

async function boot(stampedAs?: string) {
  const world = makeRecordsWorld()
  await world.provider.init()
  const kc = makeFakeKeychain()
  const secrets = createSecretsAccess({
    owner: OWNER,
    transport: stampedAs === undefined ? kc : enforcingKeychain(kc, stampedAs),
  })
  const records = createRecordsAccess({
    owner: OWNER,
    transport: world.transportFor(OWNER),
    secrets,
  })
  await records.declare({ [OIDC_PROVIDER_KIND]: oidcProviderEntryKind })
  const raw: RecordKindHandle<Record<string, unknown>> = records.kind(rawProviderDefinition)
  const v1: MigrationRecordsKindV1<Record<string, unknown>> = asMigrationKind(raw)
  const run = async (): Promise<MigrationOwnerResult> => {
    const [bound] = defineAddonMigrations(ADDON_MIGRATIONS, rehomePortsOverKind(v1))
    if (bound === undefined) throw new Error('catalogue empty')
    return bound.execute()
  }
  /**
   * A row as production left it: written by the runner GROUP owner (`auth`) through the real door,
   * so its secret is a marker under `secret://auth/…`; then moved into this addon's kind the way
   * the hub migration does (the row's `kind_id` changes, its body is untouched).
   */
  const seedOrphan = async (id: string, value: string | null): Promise<void> => {
    const groupRecords = createRecordsAccess({
      owner: GROUP,
      transport: world.transportFor(GROUP),
      secrets: createSecretsAccess({ owner: GROUP, transport: kc }),
    })
    await groupRecords.declare({ [OIDC_PROVIDER_KIND]: oidcProviderEntryKind })
    await groupRecords.kind(oidcProviderEntryKind).put({
      id,
      data: legacyProvider(id, value),
    })
    const db = world.settings.db
    const kindOf = (owner: string): number =>
      Number(
        Reflect.get(
          db
            .prepare('SELECT kind_id FROM _record_kinds WHERE owner = ? AND kind = ?')
            .get(owner, OIDC_PROVIDER_KIND) ?? {},
          'kind_id',
        ),
      )
    db.prepare('UPDATE records SET kind_id = ? WHERE kind_id = ? AND id = ?').run(
      kindOf(OWNER),
      kindOf(GROUP),
      id,
    )
  }
  return { raw, kc, run, seedOrphan }
}

function procedureResult(out: MigrationOwnerResult) {
  if (out.kind !== 'procedure') throw new Error(`expected a procedure result, got ${out.kind}`)
  return out.result
}

describe('auth-oidc rehome-group-secrets (real SQLite)', () => {
  it('the secret resolves to the original value through the addon owner and the old ref is released', async () => {
    const { raw, kc, run, seedOrphan } = await boot()
    await seedOrphan('authentik', 'ORIGINAL-SECRET')

    expect(procedureResult(await run()).outcome).toBe('done')

    const row = await raw.getResolved('authentik')
    expect(row?.data['clientSecret']).toBe('ORIGINAL-SECRET')
    expect(row?.data['displayName']).toBe('MARK-authentik')
    expect(kc.values.has(oldRef('authentik'))).toBe(false)
    const plain = await raw.get('authentik')
    expect(JSON.stringify(plain)).not.toContain('ORIGINAL-SECRET')
    expect([...kc.values.keys()]).toEqual([newRef('authentik')])
  })

  it('a row without a secret is untouched and a second run keeps the value', async () => {
    const { raw, kc, run, seedOrphan } = await boot()
    await seedOrphan('public', null)
    await seedOrphan('authentik', 'S')
    const before = await raw.get('public')
    await run()
    expect((await raw.get('public'))?.rev).toBe(before?.rev)
    await run()
    expect((await raw.getResolved('authentik'))?.data['clientSecret']).toBe('S')
    expect([...kc.values.entries()]).toEqual([[newRef('authentik'), 'S']])
  })

  it('an unreadable secret refuses before any write and keeps every row as it was', async () => {
    const { raw, kc, run, seedOrphan } = await boot()
    await seedOrphan('authentik', 'S')
    await seedOrphan('gone', 'T')
    kc.values.delete(oldRef('gone'))
    const before = await raw.get('authentik')

    const out = await run()

    expect(out.kind).toBe('failed')
    expect((await raw.get('authentik'))?.rev).toBe(before?.rev)
    expect(kc.values.get(oldRef('authentik'))).toBe('S')
  })
})

describe('auth-oidc rehome-group-secrets under the keychain ownership rule', () => {
  it('stamped as its runner group (production), the move succeeds across both owners', async () => {
    const { raw, kc, run, seedOrphan } = await boot(GROUP)
    await seedOrphan('authentik', 'ORIGINAL-SECRET')

    expect(procedureResult(await run()).outcome).toBe('done')

    expect((await raw.getResolved('authentik'))?.data['clientSecret']).toBe('ORIGINAL-SECRET')
    expect([...kc.values.keys()]).toEqual([newRef('authentik')])
  })

  it('stamped as the bare addon id, the old group ref is forbidden: it fails closed, nothing is lost', async () => {
    const { kc, run, seedOrphan } = await boot(OWNER)
    await seedOrphan('authentik', 'ORIGINAL-SECRET')

    const out = await run()

    expect(out.kind).toBe('failed')
    expect(kc.values.get(oldRef('authentik'))).toBe('ORIGINAL-SECRET')
    expect(kc.values.has(newRef('authentik'))).toBe(false)
  })

  it('another runner can touch neither ref', async () => {
    const { kc } = await boot()
    const other = enforcingKeychain(kc, 'some-other-runner')
    await expect(other.resolve({ refs: [oldRef('x')] })).rejects.toThrow(/forbidden/)
    await expect(other.resolve({ refs: [newRef('x')] })).rejects.toThrow(/forbidden/)
  })
})

export { REHOME_GROUP_SECRETS_ID }
