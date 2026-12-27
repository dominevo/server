/**
 * Who names a house item of a service (planning#1662). The names live with the addons that store
 * them: each is asked, together and under one bound, and one that does not answer is said so.
 */
import {
  type IScopedLogger,
  type ServiceMention,
  type ServiceMentions,
  ServiceMentionsSchema,
  type ServiceUsageAnswer,
  type ServiceUsageKind,
} from '@dominevo/types'
import { waitAtMost } from './source-patience.js'

/** An addon that stores things which can name a service. */
export interface UsageSource {
  /** What it stores: all of it is unread when the addon does not answer. */
  readonly kinds: readonly ServiceUsageKind[]
  readonly ask: (service: string) => Promise<ServiceMentions>
}

export interface UsageAsk {
  readonly sources: readonly UsageSource[]
  readonly service: string
  readonly timeoutMs: number
  readonly logger: IScopedLogger
}

export async function mentionsOfService({
  sources,
  service,
  timeoutMs,
  logger,
}: UsageAsk): Promise<ServiceMentions> {
  const answers = await Promise.all(
    sources.map(async ({ kinds, ask }): Promise<ServiceMentions> => {
      const waited = await waitAtMost(timeoutMs, async () =>
        ServiceMentionsSchema.parse(await ask(service)),
      )
      if (waited.status === 'ok') return waited.value
      logger.warn('services: what names a service could not be read', {
        meta: {
          service,
          kinds,
          problem: waited.status === 'hung' ? 'no answer in time' : waited.error,
        },
      })
      return { mentions: [], unread: kinds }
    }),
  )
  return {
    mentions: answers.flatMap(({ mentions }) => mentions),
    unread: [...new Set(answers.flatMap(({ unread }) => unread))],
  }
}

/** The names behind the mentions that `counts` lets through, one per stored thing. */
export function usageAnswer(
  { mentions, unread }: ServiceMentions,
  counts: (mention: ServiceMention) => boolean,
): ServiceUsageAnswer {
  const used = new Map(
    mentions.filter(counts).map(({ kind, id, name }) => [`${kind} ${id}`, { kind, name }]),
  )
  return { uses: [...used.values()], unread }
}
