import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { parseHydratedSchema } from '../schema'
import raw from './device-aggregate.json'

/**
 * A device aggregate as the hub serves it: two tabs, two writers, and one of
 * each case a renderer must get right (immediate, read-only, admin-only,
 * hidden by `showWhen`, a group, a kind a platform may not draw). Kept as the
 * JSON the wire carries, so both platforms load the same bytes.
 */
export const DEVICE_AGGREGATE_FIXTURE: ConfigUISchemaWithValues = parseHydratedSchema(raw)
