/**
 * The dispatcher's half of #483: a notification is cut down to the fields the
 * target's KIND delivers before it is sent — the kind's declaration read through
 * `deliverableFields`, never a service name.
 *
 * Alexa declares a title and nothing else, so it speaks the title and joins
 * nothing to it. A target whose kind the catalog did not answer (`fields`
 * undefined) keeps everything: unknown is not "unsupported" (D315).
 *
 * A kind that delivers the title but not the body, handed a title that
 * rendered empty, is given the rendered body instead, cut to the title's
 * limit — a speaker must not say nothing (D1030).
 */
import {
  DOMINEVO_APP_TARGET_KIND,
  NC_TEMPLATE_TITLE_MAX_CHARS,
  NOTIFIER_GROUP_KIND,
  type NotificationField,
  targetAttachmentAllows,
} from '@dominevo/types'
import type { NcNotificationInput } from './dispatcher.js'
import type { NcOutboxTargetSettings } from './target-settings.js'

/** The notification to send, and the fields that were dropped from it (for the log line). */
export interface NcDeliverableNotification {
  readonly notification: NcNotificationInput
  readonly dropped: readonly NotificationField[]
  /** True when the title was empty and the body stood in for it. */
  readonly titleFromBody: boolean
  /**
   * What the target's OWN settings (D1032) took out of a delivery its kind
   * could otherwise carry: the media it did not ask for, the buttons it turned
   * off. Named on the delivery line so a missing picture has a reason.
   */
  readonly narrowed: readonly ('attachments' | 'actions')[]
}

/** The target's own settings, applied to what was built — before the kind's cut. */
function narrowedBySettings(
  notification: NcNotificationInput,
  settings: NcOutboxTargetSettings | undefined,
): {
  readonly notification: NcNotificationInput
  readonly narrowed: readonly ('attachments' | 'actions')[]
} {
  if (settings === undefined) return { notification, narrowed: [] }
  const narrowed: ('attachments' | 'actions')[] = []
  let next = notification
  const kept = (notification.attachments ?? []).filter((part) =>
    targetAttachmentAllows(settings.attachment, part.mediaType),
  )
  if (kept.length < (notification.attachments?.length ?? 0)) {
    narrowed.push('attachments')
    const { attachments: _all, ...rest } = next
    next = kept.length > 0 ? { ...rest, attachments: kept } : rest
  }
  if (next.memberAttachments !== undefined) {
    // The lists of a group's members are cut like the group's own (D1321).
    next = {
      ...next,
      memberAttachments: Object.fromEntries(
        Object.entries(next.memberAttachments).map(
          ([id, list]) =>
            [
              id,
              list.filter((part) => targetAttachmentAllows(settings.attachment, part.mediaType)),
            ] as const,
        ),
      ),
    }
  }
  if (settings.actions === false && (notification.actions?.length ?? 0) > 0) {
    narrowed.push('actions')
    const { actions: _all, ...rest } = next
    next = rest
  }
  return { notification: next, narrowed }
}

export function deliverableNotification(
  built: NcNotificationInput,
  fields: readonly NotificationField[] | undefined,
  settings?: NcOutboxTargetSettings,
  kind?: string,
): NcDeliverableNotification {
  const narrowedBuilt = narrowedBySettings(built, settings)
  const { narrowed } = narrowedBuilt
  // `open` is read by the personal app's push alone, and only where it carries a link: every
  // other kind, and a target set to carry none, never sees it.
  const isApp = kind === DOMINEVO_APP_TARGET_KIND
  const { open, closed, ...others } = narrowedBuilt.notification
  // The closed text is for a phone that draws: the app, reached directly or through a group.
  const notification: NcNotificationInput =
    closed !== undefined && (isApp || kind === NOTIFIER_GROUP_KIND) ? { ...others, closed } : others
  if (fields === undefined) {
    return {
      notification: isApp && open !== undefined ? { ...notification, open } : notification,
      dropped: [],
      titleFromBody: false,
      narrowed,
    }
  }
  const has = (field: NotificationField): boolean => fields.includes(field)
  const dropped: NotificationField[] = []
  const note = (field: NotificationField, present: boolean): boolean => {
    if (!has(field) && present) dropped.push(field)
    return has(field)
  }
  const keepTitle = note('title', notification.title !== undefined)
  const keepBody = note('body', notification.body.length > 0)
  const keepAttachments = note('attachments', (notification.attachments?.length ?? 0) > 0)
  const keepActions = note('actions', (notification.actions?.length ?? 0) > 0)
  const keepPriority = note(
    'priority',
    notification.priority !== undefined || notification.level !== undefined,
  )
  const keepSound = note('sound', notification.sound !== undefined)
  const keepClickUrl = note('clickUrl', notification.clickUrl !== undefined)
  const {
    title: rendered,
    attachments,
    actions,
    priority,
    level,
    sound,
    clickUrl,
    body,
    blocks,
    ...rest
  } = notification
  const titleFromBody =
    keepTitle && !keepBody && (rendered ?? '').trim().length === 0 && body.trim().length > 0
  const title = titleFromBody ? body.trim().slice(0, NC_TEMPLATE_TITLE_MAX_CHARS) : rendered
  return {
    notification: {
      ...rest,
      // `body` is the one required field of the canonical message; a kind
      // that delivers none is handed an empty one.
      body: keepBody ? body : '',
      ...(keepBody && blocks !== undefined ? { blocks } : {}),
      ...(keepTitle && title !== undefined ? { title } : {}),
      ...(keepAttachments && attachments !== undefined ? { attachments } : {}),
      ...(keepActions && actions !== undefined ? { actions } : {}),
      ...(keepPriority && priority !== undefined ? { priority } : {}),
      ...(keepPriority && level !== undefined ? { level } : {}),
      ...(keepSound && sound !== undefined ? { sound } : {}),
      ...(keepClickUrl && clickUrl !== undefined ? { clickUrl } : {}),
      ...(isApp && keepClickUrl && open !== undefined ? { open } : {}),
    },
    dropped,
    titleFromBody,
    narrowed,
  }
}
