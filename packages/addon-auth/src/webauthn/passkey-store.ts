import { z } from 'zod'
import type { RecordKindHandle } from '@dominevo/types'
import { authWebauthnRecordKinds, type PasskeyBody, type PasskeyPrefBody } from './record-kinds.js'

const StoredPreferenceSchema = z.object({
  secondFactorEnabled: z.boolean(),
  updatedAt: z.number(),
})

type StoredPreference = z.infer<typeof StoredPreferenceSchema>
type PrefBody = PasskeyPrefBody

export interface StoredPasskey {
  credentialId: string
  userId: string
  publicKey: string
  counter: number
  transports: readonly string[]
  label: string
  createdAt: number
  lastUsedAt: number | null
  /** The RP ID the credential belongs to; `null` = unknown (row predates the field). */
  rpId: string | null
}

export interface PasskeyRecordsDeps {
  readonly passkeysKind: RecordKindHandle<PasskeyBody>
  readonly prefsKind: RecordKindHandle<PrefBody>
}

function parseRow(data: Record<string, unknown>): StoredPasskey {
  const credentialId = data['credentialId']
  const userId = data['userId']
  const publicKey = data['publicKey']
  const counter = data['counter']
  const transports = data['transports']
  const label = data['label']
  const createdAt = data['createdAt']
  const lastUsedAt = data['lastUsedAt']
  const rpId = data['rpId']
  if (typeof credentialId !== 'string') throw new Error('passkey row: missing credentialId')
  if (typeof userId !== 'string') throw new Error('passkey row: missing userId')
  if (typeof publicKey !== 'string') throw new Error('passkey row: missing publicKey')
  if (typeof counter !== 'number') throw new Error('passkey row: missing counter')
  if (typeof label !== 'string') throw new Error('passkey row: missing label')
  if (typeof createdAt !== 'number') throw new Error('passkey row: missing createdAt')
  return {
    credentialId,
    userId,
    publicKey,
    counter,
    transports: Array.isArray(transports) ? (transports as string[]) : [],
    label,
    createdAt,
    lastUsedAt: typeof lastUsedAt === 'number' ? lastUsedAt : null,
    rpId: typeof rpId === 'string' && rpId !== '' ? rpId : null,
  }
}

function pkToBody(pk: StoredPasskey): PasskeyBody {
  return {
    credentialId: pk.credentialId,
    userId: pk.userId,
    publicKey: pk.publicKey,
    counter: pk.counter,
    transports: pk.transports,
    label: pk.label,
    createdAt: pk.createdAt,
    lastUsedAt: pk.lastUsedAt,
    rpId: pk.rpId,
  }
}

function rowToPasskey(id: string, body: PasskeyBody): StoredPasskey {
  const { credentialId: _ignored, ...rest } = body
  return parseRow({ credentialId: id, ...rest })
}

/** The passkeys of every user, on `ctx.records` (D900: the legacy collections are gone). */
export class PasskeyStore {
  private readonly passkeysKind: RecordKindHandle<PasskeyBody>
  private readonly prefsKind: RecordKindHandle<PrefBody>

  constructor(deps: PasskeyRecordsDeps) {
    this.passkeysKind = deps.passkeysKind
    this.prefsKind = deps.prefsKind
  }

  async insert(pk: StoredPasskey): Promise<void> {
    const parsed = authWebauthnRecordKinds.passkeys.schema.safeParse(pkToBody(pk))
    if (!parsed.success) throw new Error(parsed.error.message)
    await this.passkeysKind.put({ id: pk.credentialId, data: parsed.data })
  }

  async findByCredentialId(credentialId: string): Promise<StoredPasskey | null> {
    const page = await this.passkeysKind.query({ where: { credentialId }, limit: 1 })
    const row = page.records[0]
    return row === undefined ? null : rowToPasskey(row.id, row.data)
  }

  async findByUserId(userId: string): Promise<readonly StoredPasskey[]> {
    const page = await this.passkeysKind.query({ where: { userId }, limit: 500 })
    return page.records.map((row) => rowToPasskey(row.id, row.data))
  }

  /** Every passkey of every user, paged. */
  async listAll(): Promise<readonly StoredPasskey[]> {
    const out: StoredPasskey[] = []
    let cursor: string | undefined
    do {
      const page = await this.passkeysKind.query({
        limit: 500,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) out.push(rowToPasskey(row.id, row.data))
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  /** A verified assertion: bump the counter and (re)bind the credential to the RP ID it verified against. */
  async recordAssertion(credentialId: string, counter: number, rpId: string): Promise<void> {
    const existing = await this.findByCredentialId(credentialId)
    if (!existing) return
    const next: StoredPasskey = { ...existing, counter, lastUsedAt: Date.now(), rpId }
    const parsed = authWebauthnRecordKinds.passkeys.schema.safeParse(pkToBody(next))
    if (!parsed.success) return
    await this.passkeysKind.put({ id: credentialId, data: parsed.data })
  }

  async delete(credentialId: string): Promise<void> {
    await this.passkeysKind.delete(credentialId)
  }

  async getSecondFactorPreference(userId: string): Promise<boolean> {
    const row = await this.prefsKind.get(userId)
    const parsed = StoredPreferenceSchema.safeParse(row?.data)
    return parsed.success ? parsed.data.secondFactorEnabled : false
  }

  async setSecondFactorPreference(userId: string, enabled: boolean): Promise<void> {
    const value: StoredPreference = { secondFactorEnabled: enabled, updatedAt: Date.now() }
    const parsed = authWebauthnRecordKinds['passkey-prefs'].schema.safeParse(value)
    if (!parsed.success) throw new Error(parsed.error.message)
    await this.prefsKind.put({ id: userId, data: parsed.data })
  }
}
