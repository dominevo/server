/** The ports of `rehome-group-secrets`, bound over the provider records through the migration API. */
import {
  type DefinedRecordKind,
  type MigrationApiV1,
  type MigrationRecordsKindV1,
  REDACTED_SECRET,
} from '@dominevo/types'
import { z } from 'zod'
import { oidcProviderEntryKind } from '../oidc-provider-record-kinds.js'
import type { RehomeSecretPorts, SecretRow } from './rehome-group-secrets.js'

const PAGE = 200

type RawBody = Record<string, unknown>

/** The provider kind with a body schema that does not drop what the current schema no longer names. */
export const rawProviderDefinition: DefinedRecordKind<z.ZodType<RawBody>> = {
  name: oidcProviderEntryKind.name,
  declaration: oidcProviderEntryKind.declaration,
  schema: z.record(z.string(), z.unknown()),
}

type Row = { readonly id: string; readonly data: Readonly<Record<string, unknown>> }

async function readAll(
  providers: MigrationRecordsKindV1<RawBody>,
  resolveSecrets: boolean,
): Promise<readonly Row[]> {
  const rows: Row[] = []
  let cursor: string | undefined
  do {
    const page = await providers.query({
      limit: PAGE,
      resolveSecrets,
      ...(cursor === undefined ? {} : { cursor }),
    })
    rows.push(...page.records)
    cursor = page.nextCursor ?? undefined
  } while (cursor !== undefined)
  return rows
}

function stringFields(data: Readonly<Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [field, value] of Object.entries(data)) {
    if (typeof value === 'string' && value !== REDACTED_SECRET) out[field] = value
  }
  return out
}

export function rehomePortsOver(api: Pick<MigrationApiV1, 'records'>): RehomeSecretPorts {
  return rehomePortsOverKind(api.records.kind(rawProviderDefinition))
}

export function rehomePortsOverKind(providers: MigrationRecordsKindV1<RawBody>): RehomeSecretPorts {
  return {
    async readSecretRows(): Promise<readonly SecretRow[]> {
      const plain = await readAll(providers, false)
      const resolved = new Map((await readAll(providers, true)).map((row) => [row.id, row.data]))
      return plain.map((row) => ({
        id: row.id,
        secretFields: Object.entries(row.data)
          .filter(([, value]) => value === REDACTED_SECRET)
          .map(([field]) => field),
        resolved: stringFields(resolved.get(row.id) ?? {}),
      }))
    },
    async writeSecrets(id, secrets): Promise<void> {
      await providers.patch({ id, partial: secrets })
    },
    async readBack(id) {
      const row = await providers.getResolved({ id })
      return row === null ? null : stringFields(row.data)
    },
  }
}
