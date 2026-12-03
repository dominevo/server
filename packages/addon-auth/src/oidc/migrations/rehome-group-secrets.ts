/**
 * The secrets of the OIDC provider rows that were written while the records owner was the runner
 * GROUP (`auth`) and are filed in the keychain under that owner (planning#896).
 *
 * The hub migration `hub/2026-12-03-records-group-owner-rehome` moves the rows to this addon's
 * kind but leaves their markers (`secret://auth/row/…`): the keychain is outside its transaction.
 * This procedure finishes the move from inside the addon, whose keychain calls still carry the
 * runner stamp (`auth`), so the old ref is within its reach. The records door does the filing:
 * writing a secret field with its plain value puts it under THIS addon's ref, rewrites the marker
 * and releases the ref the row held before.
 *
 * Fails closed. Every secret is RESOLVED before anything is written: a row whose secret cannot be
 * read refuses the whole step and leaves every row as it was. A row is then re-written with its
 * own value and read back RESOLVED; a value that does not read back equal fails the step loudly.
 * Rows that carry no secret (a public client) are never touched, and a row whose secret already
 * lives under this addon is re-written with the identical value, which the keychain does not
 * version, so a rerun changes nothing a reader can see.
 */
import type { MigrationProcedureResult } from '@dominevo/types'

export const OIDC_SECRETS_OWNER = 'auth-oidc'
export const REHOME_GROUP_SECRETS_ID = 'auth-oidc/2026-12-03-rehome-group-secrets'

/** One provider row's secret fields: which exist, and what each resolved to. */
export interface SecretRow {
  readonly id: string
  /** Secret fields the row carries (the door redacts them on a plain read). */
  readonly secretFields: readonly string[]
  /** The resolved plain values; a field the keychain could not answer is absent. */
  readonly resolved: Readonly<Record<string, string>>
}

export interface RehomeSecretPorts {
  /** Every provider row with its secret fields and their resolved values. A failed read throws. */
  readSecretRows(): Promise<readonly SecretRow[]>
  /** Set secret fields; the door files them under this addon's refs and releases the old ones. */
  writeSecrets(id: string, secrets: Readonly<Record<string, string>>): Promise<void>
  /** The row's secret fields, RESOLVED; `null` when the row is gone. */
  readBack(id: string): Promise<Readonly<Record<string, string>> | null>
}

export async function rehomeGroupSecrets(
  ports: RehomeSecretPorts,
): Promise<MigrationProcedureResult> {
  const rows = (await ports.readSecretRows()).filter((row) => row.secretFields.length > 0)
  if (rows.length === 0) return { outcome: 'already-done', summary: { reason: 'no-secrets' } }

  const lost = rows.flatMap((row) =>
    row.secretFields
      .filter((field) => row.resolved[field] === undefined)
      .map((f) => `${row.id}.${f}`),
  )
  if (lost.length > 0) {
    // Names, never values; nothing has been written.
    throw new Error(
      `auth-oidc: ${lost.length} provider secret(s) cannot be read from the keychain (${lost.join(', ')}); nothing was moved`,
    )
  }

  for (const row of rows) {
    const expected: Record<string, string> = {}
    for (const field of row.secretFields) expected[field] = row.resolved[field] ?? ''
    await ports.writeSecrets(row.id, expected)
    const back = await ports.readBack(row.id)
    const same = back !== null && Object.entries(expected).every(([f, v]) => back[f] === v)
    if (!same) {
      throw new Error(
        `auth-oidc: provider '${row.id}' did not read back with its secret after the move`,
      )
    }
  }
  return { outcome: 'done', summary: { providers: rows.length } }
}
