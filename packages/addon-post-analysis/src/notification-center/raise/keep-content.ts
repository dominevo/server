/**
 * `notification-send.keepContent` (planning#1607): the content of a push this centre does not make.
 *
 * A post into a notifier group is delivered by the core notifier, which gives each app member its
 * own `dlv_` reference before any push leaves. The store of the frozen contents and the
 * `content/<dlv>` plane are this centre's, so the core notifier hands the blocks and the references
 * over here: ONE content is kept for the post and every reference opens it, each for its own owner.
 *
 * Whatever is not kept is answered by name and logged, and the push goes out with its text.
 */
import {
  type BlockMoreWords,
  type IScopedLogger,
  isDeliveryRef,
  judgeNotificationBlocks,
  type NotificationKeepContentInput,
  type NotificationKeepContentOutput,
  NOTIFIER_GROUP_ADDON_ID,
} from '@dominevo/types'
import { freezeContent, type NcContentSetPort } from '../content-freeze.js'
import { groupPostDeliveryId } from '../content-set.js'
import type { NcDeliveryIndex } from '../delivery-index.js'

export interface NcKeepContentPorts {
  readonly index: Pick<NcDeliveryIndex, 'register' | 'deliveryIdOf'>
  readonly contents: NcContentSetPort
}

export interface NcKeepContentDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly more: BlockMoreWords
  /** Absent on a node that keeps no notification content. */
  readonly ports?: NcKeepContentPorts
}

export async function keepPushContent(
  deps: NcKeepContentDeps,
  caller: string | null,
  input: NotificationKeepContentInput,
): Promise<NotificationKeepContentOutput> {
  const refuse = (
    reason: Extract<NotificationKeepContentOutput, { ok: false }>['reason'],
    detail?: string,
  ): NotificationKeepContentOutput => {
    deps.logger.warn('push content not kept: the push goes with title and text', {
      meta: { deliveryId: input.deliveryId, caller, reason, detail },
    })
    return { ok: false, reason, ...(detail === undefined ? {} : { detail }) }
  }
  // The caller states whose each reference is, so only the addon that mints them is believed.
  if (caller !== NOTIFIER_GROUP_ADDON_ID) return refuse('not-allowed')
  const { ports } = deps
  if (ports === undefined) return refuse('not-kept', 'no content store')
  const judged = judgeNotificationBlocks(input.blocks, deps.more)
  if (!judged.ok) return refuse(judged.reason, judged.detail)
  const taken = input.refs.some((entry) => {
    const held = ports.index.deliveryIdOf(entry.ref)
    return !isDeliveryRef(entry.ref) || held.ok || held.reason !== 'unknown'
  })
  if (taken) return refuse('not-kept', 'a reference is not a new one')
  const owner = groupPostDeliveryId(input.deliveryId)
  const contentId = await freezeContent(
    { logger: deps.logger, contents: ports.contents, now: deps.now },
    { deliveryId: owner, deviceId: 0, content: judged.content, meta: { deliveryId: owner } },
  )
  if (contentId === null) return { ok: false, reason: 'not-kept', detail: 'the store refused it' }
  for (const { ref, ownerUserId } of input.refs) {
    ports.index.register({ deliveryId: `${owner}:${ref}`, ownerUserId, ref, media: [], contentId })
  }
  return { ok: true }
}
