import { NetShareProtocolSchema, NetShareSchema } from '@dominevo/types'
import { z } from 'zod'

/**
 * A share as stored BEFORE `kind` and `protocol` became one field (planning#1142): `kind` was
 * what the operator picked, `protocol` an optional second field that only ever held `sftp`.
 */
const LegacyShareSchema = NetShareSchema.omit({ protocol: true }).extend({
  kind: NetShareProtocolSchema,
  protocol: z.string().optional(),
})

/**
 * Reads a stored share of either shape into the one-field shape. The rule for a legacy record
 * is fixed: the old `kind` becomes the `protocol`, and the old `protocol` is dropped. `kind` is
 * what every read gated on (a `smb` share with a stored `sftp` protocol was refused as not
 * browsable), so a record keeps behaving as it did. Every other field passes through untouched.
 * A record with no `kind` is already the new shape; it is rewritten only when the host next changes.
 */
export const StoredShareSchema = z.union([
  LegacyShareSchema.transform(({ kind, protocol: _dropped, ...rest }) => ({
    ...rest,
    protocol: kind,
  })),
  NetShareSchema,
])
