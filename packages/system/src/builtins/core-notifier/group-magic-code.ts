import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import {
  type CapCaller,
  defineRecordKinds,
  type DefinedRecordKind,
  type IScopedLogger,
  type RecordKindHandle,
  type RecordsAccess,
  type Target,
} from '@dominevo/types'
import { requireGroupAccess } from './group-access.js'

/** The prefix a code carries, so a leaked one is recognisable in a paste. */
export const MAGIC_CODE_PREFIX = 'ngc_'

/**
 * One magic code per group (planning#1259 S2.5). The code itself is a keychain secret (the field is
 * declared `secret`, the record engine keeps it there and a row never holds it); the sha256 beside
 * it is NOT a secret and is what a post is looked up by, so a code is never read to be compared.
 */
export interface GroupMagicCode {
  readonly groupId: string
  /** The code itself: a keychain value, shown as a redaction on every read that does not resolve secrets. */
  readonly code: string
  readonly sha256: string
  readonly createdAt: number
}

const GroupMagicCodeSchema: z.ZodType<GroupMagicCode> = z.object({
  groupId: z.string().min(1),
  code: z.string().min(1).meta({ secret: true }),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.number(),
})

const _magicCodeRecordKinds = defineRecordKinds({
  'notification-group-magic-codes': {
    schema: GroupMagicCodeSchema,
    class: 'config',
    writeTrigger:
      "an administrator or the owner issues or rotates a notifier group's magic code (notification-groups.rotateMagicCode); the row id IS the group id, so a rotation replaces the old code",
    device: 'none',
    at: 'none',
    retention: {
      none: 'a row goes only on revokeMagicCode or when its group is deleted; bounded by the number of groups',
    },
  },
})
export type GroupMagicCodeRecordKindsMap = {
  readonly 'notification-group-magic-codes': DefinedRecordKind<z.ZodType<GroupMagicCode>>
}
export const groupMagicCodeRecordKinds: GroupMagicCodeRecordKindsMap = _magicCodeRecordKinds

export function magicCodeHash(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex')
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  return left.length === right.length && timingSafeEqual(left, right)
}

export interface GroupMagicCodeDeps {
  readonly groups: { readonly getById: (id: string) => Promise<Target | null> }
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly mint?: () => string
}

export interface GroupMagicCodeService {
  rotate(groupId: string, caller: CapCaller): Promise<{ readonly code: string }>
  reveal(groupId: string, caller: CapCaller): Promise<{ readonly code: string | null }>
  revoke(groupId: string, caller: CapCaller): Promise<{ readonly revoked: boolean }>
  /** The group a code belongs to, or null. Compares hashes in constant time; logs nothing about the code. */
  resolve(code: string): Promise<string | null>
  /** The groups that have a code: ids alone, nothing is revealed. Callers serve it only to who may manage the group. */
  issued(): Promise<ReadonlySet<string>>
  /** Forget the code of a group that is gone. */
  release(groupId: string): Promise<void>
}

const PAGE = 200

export function createGroupMagicCodeService(
  records: Pick<RecordsAccess, 'kind'>,
  deps: GroupMagicCodeDeps,
): GroupMagicCodeService {
  const rows: RecordKindHandle<GroupMagicCode> = records.kind(
    groupMagicCodeRecordKinds['notification-group-magic-codes'],
  )
  const mint =
    deps.mint ?? ((): string => MAGIC_CODE_PREFIX + randomBytes(24).toString('base64url'))

  const gate = async (groupId: string, caller: CapCaller, action: string): Promise<void> => {
    await requireGroupAccess(deps, groupId, caller, `magic code ${action}`)
  }

  return {
    async rotate(groupId, caller) {
      await gate(groupId, caller, 'rotate')
      const code = mint()
      await rows.put({
        id: groupId,
        data: { groupId, code, sha256: magicCodeHash(code), createdAt: deps.now() },
      })
      deps.logger.info('group magic code rotated', { meta: { groupId, by: caller.userId } })
      return { code }
    },

    async reveal(groupId, caller) {
      await gate(groupId, caller, 'reveal')
      const row = await rows.getResolved(groupId)
      deps.logger.info('group magic code revealed', {
        meta: { groupId, by: caller.userId, issued: row !== null },
      })
      return { code: row === null ? null : row.data.code }
    },

    async revoke(groupId, caller) {
      await gate(groupId, caller, 'revoke')
      const revoked = await rows.delete(groupId)
      deps.logger.info('group magic code revoked', {
        meta: { groupId, by: caller.userId, revoked },
      })
      return { revoked }
    },

    async resolve(code) {
      const wanted = magicCodeHash(code)
      let found: string | null = null
      let cursor: string | undefined
      do {
        const page = await rows.query({
          limit: PAGE,
          ...(cursor === undefined ? {} : { cursor }),
        })
        // Every row is compared, a hit does not stop the scan: the time does not say where it was.
        for (const row of page.records) {
          if (sameHash(row.data.sha256, wanted)) found = row.data.groupId
        }
        cursor = page.nextCursor ?? undefined
      } while (cursor !== undefined)
      return found
    },

    async issued() {
      const ids = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await rows.query({ limit: PAGE, ...(cursor === undefined ? {} : { cursor }) })
        for (const row of page.records) ids.add(row.id)
        cursor = page.nextCursor ?? undefined
      } while (cursor !== undefined)
      return ids
    },

    async release(groupId) {
      await rows.delete(groupId)
    },
  }
}
