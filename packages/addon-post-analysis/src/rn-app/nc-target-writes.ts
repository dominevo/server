/**
 * nc-target-writes — the person's own notifier targets, read and written through
 * `notificationGroups.*OwnNotifier*`. The hub takes the person from the call and answers only what is
 * theirs, so nothing here names an owner. `integrationInstances` is an administrator's door: an
 * ordinary person's app is refused there. Pure over a client, so it is unit-tested.
 */
import type { KitCapClient } from '@dominevo/viewer-kit'
import { z } from 'zod'
import type { NcTargetInstance } from './nc-model.js'

const CAP = 'notificationGroups'

const OwnNotifiersSchema = z.object({
  notifiers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.string(),
      enabled: z.boolean(),
      settings: z.record(z.string(), z.unknown()),
      hidden: z.array(z.string()),
      editable: z.array(z.string()),
    }),
  ),
})
const TestResultSchema = z.object({
  outcome: z.enum(['delivered', 'failed', 'untestable']),
  reason: z.enum(['refused', 'timed-out', 'not-delivered']).optional(),
  error: z.string().optional(),
})
export type NcTestReason = NonNullable<z.infer<typeof TestResultSchema>['reason']>

/** Every notifier of the person who is signed in. */
export async function readOwnNotifiers(
  client: Pick<KitCapClient, 'query'>,
): Promise<readonly NcTargetInstance[]> {
  const answer = await client.query(CAP, 'listOwnNotifiers', {})
  return OwnNotifiersSchema.parse(answer).notifiers.map(({ settings, ...row }) => ({
    ...row,
    formValues: settings,
  }))
}

export type NcTestOutcome =
  | { readonly kind: 'ok' }
  /** `error`: what the remote side said, for an administrator only. */
  | { readonly kind: 'failed'; readonly reason: NcTestReason; readonly error: string | null }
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

export function makeNcTargetWrites(client: Pick<KitCapClient, 'mutate'>): NcTargetWrites {
  const change = async (input: Readonly<Record<string, unknown>>): Promise<void> => {
    await client.mutate(CAP, 'updateOwnNotifier', input)
  }
  return {
    save: async ({ existing, name, kind, enabled, config }) => {
      if (existing !== null) {
        return change({ notifierId: existing.id, name, settings: config, enabled })
      }
      await client.mutate(CAP, 'createOwnNotifier', { name, kind, settings: config, enabled })
    },
    setEnabled: (id, enabled) => change({ notifierId: id, enabled }),
    remove: async (id) => {
      await client.mutate(CAP, 'deleteOwnNotifier', { notifierId: id })
    },
    test: async (id) => {
      const result = TestResultSchema.parse(
        await client.mutate(CAP, 'testOwnNotifier', { notifierId: id }),
      )
      switch (result.outcome) {
        case 'delivered':
          return { kind: 'ok' }
        case 'untestable':
          return { kind: 'untestable' }
        case 'failed':
          return {
            kind: 'failed',
            reason: result.reason ?? 'not-delivered',
            error: result.error ?? null,
          }
      }
    },
  }
}
