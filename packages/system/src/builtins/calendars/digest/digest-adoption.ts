/**
 * The calendars' side of the one-release hand-over of the digests (planning#1452). A rule is taken
 * over ONCE: whatever is already stored under its id, a deleted rule included, wins. Every refusal
 * is given before anything is stored, so the notification centre may go on sending that rule.
 */
import {
  forbiddenError,
  isCalendarDigestAdoptionCaller,
  type CalendarDigestAdoptInput,
  type CalendarDigestAdoptOutput,
  type ICalendarDigestAdoptionProvider,
  type IScopedLogger,
  type NotificationTargetsRead,
} from '@dominevo/types'
import { messageOf } from '../calendars-write-access.js'
import type { DigestUser } from './digest-producer.js'
import { DigestConfigSchema, type DigestConfig } from './digest-rule.js'
import type { DigestStore } from './digest-store.js'

export interface DigestAdoptionDeps {
  readonly store: Pick<DigestStore, 'row' | 'create'>
  readonly users: () => Promise<readonly DigestUser[]>
  readonly targets: () => Promise<NotificationTargetsRead>
  readonly logger: IScopedLogger
  readonly now: () => number
}

async function refusalOf(
  deps: DigestAdoptionDeps,
  rule: CalendarDigestAdoptInput,
  config: DigestConfig,
): Promise<string | null> {
  if (config.schedule.modes !== undefined) return 'its schedule depends on the season or holidays'
  let users: readonly DigestUser[]
  let targets: NotificationTargetsRead
  try {
    users = await deps.users()
    targets = await deps.targets()
  } catch (err: unknown) {
    return `people or notification targets cannot be read now: ${messageOf(err)}`
  }
  const owner = users.find((user) => user.id === rule.ownerUserId)
  if (owner === undefined) return 'its owner does not exist'
  if (owner.isAdmin) return null
  // Here a digest reaches somebody else's target only for an administrator: moved, this one would
  // stop arriving there.
  const foreign = targets.targets.some(
    (target) =>
      config.targetIds.includes(target.id) &&
      target.ownerUserId !== undefined &&
      target.ownerUserId !== rule.ownerUserId,
  )
  return foreign ? 'it sends to a target of another person' : null
}

export function createDigestAdoption(deps: DigestAdoptionDeps): ICalendarDigestAdoptionProvider {
  /**
   * One adoption at a time: a call its caller gave up on may still store the rule, and the next
   * one must see that instead of refusing it.
   */
  let queue: Promise<unknown> = Promise.resolve()

  async function adopt(rule: CalendarDigestAdoptInput): Promise<CalendarDigestAdoptOutput> {
    if ((await deps.store.row(rule.id)) !== null) return { status: 'already' }
    const parsed = DigestConfigSchema.safeParse(rule.config)
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')
      return { status: 'refused', reason: `its settings do not fit: ${fields}` }
    }
    const reason = await refusalOf(deps, rule, parsed.data)
    if (reason !== null) return { status: 'refused', reason }
    const created = await deps.store.create(rule.id, {
      ownerUserId: rule.ownerUserId,
      name: rule.name,
      enabled: rule.enabled,
      config: rule.config,
      rev: 1,
      ...(rule.generatedAt !== undefined ? { generatedAt: rule.generatedAt } : {}),
      ...(rule.settled !== undefined
        ? {
            progress: {
              windowEndMs: rule.settled.windowEndMs,
              firstTriedMs: deps.now(),
              settledTargetIds: rule.settled.targetIds,
            },
          }
        : {}),
      adopted: true,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    })
    return { status: created === null ? 'already' : 'adopted' }
  }

  return {
    adopt: async (input) => {
      if (!isCalendarDigestAdoptionCaller(input)) {
        throw forbiddenError('only the notification centre hands over calendar digests')
      }
      const run = queue.then(() => adopt(input))
      queue = run.catch(() => undefined)
      const answer = await run
      const meta = { ruleId: input.id, status: answer.status, reason: answer.reason }
      if (answer.status === 'refused') {
        deps.logger.warn('calendar digest not taken over; the notification centre keeps it', {
          meta,
        })
      } else deps.logger.info('calendar digest taken over from the notification centre', { meta })
      return answer
    },
  }
}
