/** Who names a value of a service: what the owner of those names answers, and what a reader is told. */
import { z } from 'zod'
import type { ServiceValueRef } from './refs.js'

/** What can name a value of a service. A scheduler and an action are automations of their own kind. */
export const ServiceUsageKindSchema = z.enum([
  'automation',
  'scheduler',
  'action',
  'notification-rule',
])
export type ServiceUsageKind = z.infer<typeof ServiceUsageKindSchema>

export const ServiceUsageSchema = z.object({ kind: ServiceUsageKindSchema, name: z.string() })
export type ServiceUsage = z.infer<typeof ServiceUsageSchema>

/** The addon that alone is told every mention (`listServiceMentions`): the services door. */
export const SERVICE_MENTIONS_CALLER = 'services'

/** One name and one item it reads; `null` when the ref carries no item. */
export const ServiceMentionSchema = ServiceUsageSchema.extend({
  /** The stored thing itself: two may carry one name. */
  id: z.string(),
  item: z.string().nullable(),
})
export type ServiceMention = z.infer<typeof ServiceMentionSchema>

/** Everything of one owner that names a service, for the services door alone. */
export const ServiceMentionsSchema = z.object({
  mentions: z.array(ServiceMentionSchema).readonly(),
  /** The kinds of which something could not be read: `mentions` may lack some of them. */
  unread: z.array(ServiceUsageKindSchema).readonly(),
})
export type ServiceMentions = z.infer<typeof ServiceMentionsSchema>

export const ServiceUsageAnswerSchema = z.object({
  /** `null` = not known (see `reason`); an empty list = nothing that was read names it. */
  uses: z.array(ServiceUsageSchema).readonly().nullable(),
  /** The kinds that were not read whole. Unless it is empty, `uses` may lack some of them. */
  unread: z.array(ServiceUsageKindSchema).readonly(),
  reason: z.enum(['not-visible', 'read-failed']).optional(),
})
export type ServiceUsageAnswer = z.infer<typeof ServiceUsageAnswerSchema>

export interface ServiceNamer {
  readonly kind: ServiceUsageKind
  readonly id: string
  readonly name: string
}

/** The items of `service` that `refs` read, once each. */
export function serviceMentionsOf(
  { kind, id, name }: ServiceNamer,
  refs: readonly Pick<ServiceValueRef, 'service' | 'item'>[],
  service: string,
): readonly ServiceMention[] {
  const items = new Set(
    refs.filter((ref) => ref.service === service).map(({ item }) => item ?? null),
  )
  return [...items].map((item) => ({ kind, id, name, item }))
}
