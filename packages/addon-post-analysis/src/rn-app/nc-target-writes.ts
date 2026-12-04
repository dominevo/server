/**
 * nc-target-writes — the person's own notifier targets through the hub's `integrationInstances` door
 * pinned to the `notifiers` addon. Every write first re-reads the row and acts only when its owner key is
 * the signed-in person's id (fail closed, `ownerOf`), and a create stamps that key. The hub is the
 * authority; this is the same check made before asking. Pure over a `call` seam, so it is unit-tested.
 */
import { z } from 'zod'
import {
  NC_TARGET_OWNER_KEY,
  NcTargetInstanceSchema,
  NOTIFIERS_ADDON_ID,
  type NcTargetInstance,
} from './nc-model.js'

export type NcInstanceMethod =
  | 'getInstance'
  | 'createInstance'
  | 'updateInstance'
  | 'setInstanceEnabled'
  | 'deleteInstance'
  | 'testInstance'

export interface NcTargetWriteEnv {
  /** One `integrationInstances.<method>` mutation; the input already carries `addonId`. */
  readonly call: (
    method: NcInstanceMethod,
    input: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>
}

const NullableInstanceSchema = NcTargetInstanceSchema.nullable()
const CreatedSchema = z.object({ id: z.string() })
const TestResultSchema = z.object({ success: z.boolean(), error: z.string().optional() })
/** A hub without the optional `testInstance` procedure. */
const NO_PROCEDURE = /NOT_FOUND|No procedure found/i

export type NcTestOutcome =
  | { readonly kind: 'ok' }
  | { readonly kind: 'failed'; readonly error: string | null }
  | { readonly kind: 'untestable' }

export interface NcTargetSave {
  /** `null` creates. */
  readonly existing: NcTargetInstance | null
  readonly name: string
  readonly kind: string
  readonly enabled: boolean
  /** The serialized config (`serializeConfig`): declared fields only. */
  readonly config: Readonly<Record<string, unknown>>
}

export interface NcTargetWrites {
  readonly save: (input: NcTargetSave) => Promise<void>
  readonly setEnabled: (id: string, enabled: boolean) => Promise<void>
  readonly remove: (id: string) => Promise<void>
  readonly test: (id: string) => Promise<NcTestOutcome>
}

export function makeNcTargetWrites(env: NcTargetWriteEnv, userId: string): NcTargetWrites {
  if (userId.length === 0) throw new Error('authenticated user required')
  const call = <T>(
    method: NcInstanceMethod,
    input: Readonly<Record<string, unknown>>,
    out: z.ZodType<T>,
  ): Promise<T> =>
    env.call(method, { addonId: NOTIFIERS_ADDON_ID, ...input }).then((raw) => out.parse(raw))

  const requireOwn = async (id: string): Promise<NcTargetInstance> => {
    const row = await call('getInstance', { id }, NullableInstanceSchema)
    if (row === null || row.formValues[NC_TARGET_OWNER_KEY] !== userId) {
      throw new Error(`target not owned: ${id}`)
    }
    return row
  }

  return {
    save: async ({ existing, name, kind, enabled, config }) => {
      const values = { ...config, [NC_TARGET_OWNER_KEY]: userId }
      let id: string
      if (existing !== null) {
        id = (await requireOwn(existing.id)).id
        await call('updateInstance', { id, name, values }, z.unknown())
      } else {
        id = (await call('createInstance', { name, kind, values }, CreatedSchema)).id
      }
      if (enabled !== (existing?.enabled !== false)) {
        await call('setInstanceEnabled', { id, enabled }, z.unknown())
      }
    },
    setEnabled: async (id, enabled) => {
      await requireOwn(id)
      await call('setInstanceEnabled', { id, enabled }, z.unknown())
    },
    remove: async (id) => {
      await requireOwn(id)
      await call('deleteInstance', { id }, z.unknown())
    },
    test: async (id) => {
      await requireOwn(id)
      try {
        const result = await call('testInstance', { id, values: {} }, TestResultSchema)
        return result.success ? { kind: 'ok' } : { kind: 'failed', error: result.error ?? null }
      } catch (err) {
        if (err instanceof Error && NO_PROCEDURE.test(err.message)) return { kind: 'untestable' }
        throw err
      }
    },
  }
}
