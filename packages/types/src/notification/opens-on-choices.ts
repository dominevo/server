/**
 * Which choices of "Opens on" (`opens-on.ts`, planning#1715) a rule and one of its destinations can
 * make, and why the others are not possible: the one answer every rule editor reads. The hub judges
 * each notification again when it sends it (`opens-on-field.ts` of the notification centre); this only
 * says, while the rule is written, what it could never honour.
 *
 * What the editor cannot know is not called impossible: devices that have not been read yet, the
 * camera a sensor is linked to, the pictures an alarm takes from the rule that set it off.
 */
import type {
  NcConditions,
  NcTargetAttachment,
  NcTargetOverride,
  NcTargetOverrides,
} from '../capabilities/notification-rules.cap.js'
import { targetAttachmentAllows } from './notification-fields.js'
import type { NotificationOpensOn } from './opens-on.js'
import { type NcRuleKind, ruleKindHasPictures, ruleKindSpec } from './rule-kinds.js'

/** Why a choice is not possible; each has its sentence in the catalogue of the editor. */
export type OpensOnReason =
  | 'liveNone'
  | 'liveSummary'
  | 'clipOff'
  | 'clipNever'
  | 'clipDestination'
  | 'debugRule'
  | 'debugDestination'
  | 'debugNothing'

export interface OpensOnBlock {
  readonly reason: OpensOnReason
}

/** The choices that are not possible, each with its reason. */
export type OpensOnBlocks = Readonly<Partial<Record<NotificationOpensOn, OpensOnBlock>>>

export type OpensOnMovingMedia = 'video' | 'gif'

/** What a rule offers to open on, before its destinations are looked at. */
export interface OpensOnRule {
  readonly live: OpensOnBlock | undefined
  readonly clip: OpensOnBlock | undefined
  /** The moving pictures it sends; what one destination takes of them is judged there. */
  readonly sends: readonly OpensOnMovingMedia[]
  /** Its notifications have boxes to review. */
  readonly hasBoxes: boolean
}

/** What a destination's panel needs of its rule: what is possible, and what the rule chose. */
export interface OpensOnOfRule {
  readonly rule: OpensOnRule
  readonly value: NotificationOpensOn | undefined
}

/** A summary is filed under the first of its cameras and carries one still picture. */
export const SUMMARY_OPENS_ON: OpensOnRule = {
  live: { reason: 'liveSummary' },
  clip: { reason: 'clipNever' },
  sends: [],
  hasBoxes: false,
}

/**
 * A timelapse sends one notification per camera, with the video it made whatever its preview is;
 * it has no boxes.
 */
export const TIMELAPSE_OPENS_ON: OpensOnRule = {
  live: undefined,
  clip: undefined,
  sends: ['video'],
  hasBoxes: false,
}

const CAMERA_TYPE = 'camera'
const BOTH: readonly OpensOnMovingMedia[] = ['video', 'gif']

/** An event rule as far as this question reads it, whatever form it is written in. */
export interface OpensOnSubject {
  readonly kind: NcRuleKind
  readonly systemEvent?: NcConditions['systemEvent']
  /** The devices the rule is limited to; absent = every device. */
  readonly devices?: readonly number[] | undefined
  readonly sendsClip: boolean
  readonly sendsGif: boolean
}

/**
 * The devices whose type decides `live`; empty = none is named, or their type decides nothing:
 * an alarm is filed under the camera that set it off, a mixed rule may hear one, the other system
 * events are judged by their kind, and the camera a sensor is linked to is not on the rule.
 */
export function opensOnDevices(subject: OpensOnSubject): readonly number[] {
  switch (subject.kind) {
    case 'alarm':
    case 'mixed':
    case 'system':
    case 'sensor':
      return []
    case 'device-events':
      return subject.systemEvent?.deviceIds ?? []
    default:
      return subject.devices ?? []
  }
}

/**
 * The hub looks at the device of each notification, so a rule on several cameras can open live.
 * Blocked only when none of its notifications can be about a camera.
 */
function liveOf(
  subject: OpensOnSubject,
  mayBeCamera: (deviceId: number) => boolean,
): OpensOnBlock | undefined {
  const none: OpensOnBlock = { reason: 'liveNone' }
  const about = subject.systemEvent
  if (subject.kind === 'system') {
    // An export is filed under its camera; the other system events have none.
    return about?.kinds?.includes('export-completed') ? undefined : none
  }
  if (subject.kind === 'device-events' && about?.deviceTypes?.includes(CAMERA_TYPE) === false) {
    return none
  }
  const named = opensOnDevices(subject)
  return named.length === 0 || named.some(mayBeCamera) ? undefined : none
}

/** `mayBeCamera`: true also for a device whose type is not known. */
export function eventRuleOpensOn(
  subject: OpensOnSubject,
  mayBeCamera: (deviceId: number) => boolean,
): OpensOnRule {
  const spec = ruleKindSpec(subject.kind)
  const own: readonly OpensOnMovingMedia[] = [
    ...(subject.sendsClip ? (['video'] as const) : []),
    ...(subject.sendsGif ? (['gif'] as const) : []),
  ]
  const sends = spec.carriesMedia ? own : spec.deliversSourceRulePictures ? BOTH : []
  const clipReason: OpensOnReason = spec.carriesMedia ? 'clipOff' : 'clipNever'
  return {
    live: liveOf(subject, mayBeCamera),
    clip: sends.length > 0 ? undefined : { reason: clipReason },
    sends,
    hasBoxes: ruleKindHasPictures(spec),
  }
}

function blocksOf(
  live: OpensOnBlock | undefined,
  clip: OpensOnBlock | undefined,
  debug: OpensOnBlock | undefined,
): OpensOnBlocks {
  return {
    ...(live !== undefined ? { live } : {}),
    ...(clip !== undefined ? { clip } : {}),
    ...(debug !== undefined ? { debug } : {}),
  }
}

function debugBlock(rule: OpensOnRule, on: boolean, off: OpensOnReason): OpensOnBlock | undefined {
  if (!rule.hasBoxes) return { reason: 'debugNothing' }
  return on ? undefined : { reason: off }
}

/** `debugOn`: at least one destination of the rule has its debug tools on ({@link anyDebugTools}). */
export function ruleOpensOnBlocks(rule: OpensOnRule, debugOn: boolean): OpensOnBlocks {
  return blocksOf(rule.live, rule.clip, debugBlock(rule, debugOn, 'debugRule'))
}

/** `takes`: the picture kinds its notifier can send; undefined = not described yet. */
export function destinationOpensOnBlocks(
  rule: OpensOnRule,
  own: Pick<NcTargetOverride, 'attachment' | 'debugTools'>,
  takes: readonly NcTargetAttachment[] | undefined,
): OpensOnBlocks {
  const reaches = rule.sends.some(
    (media) =>
      targetAttachmentAllows(own.attachment, media) &&
      (takes?.some((kind) => targetAttachmentAllows(kind, media)) ?? true),
  )
  return blocksOf(
    rule.live,
    rule.clip ?? (reaches ? undefined : { reason: 'clipDestination' }),
    debugBlock(rule, own.debugTools === true, 'debugDestination'),
  )
}

/** Only a destination with an opened view can open on them; others get a drawn picture. */
export function anyDebugTools(
  targetIds: readonly string[],
  overrides: NcTargetOverrides,
  hasOpenedView: (targetId: string) => boolean,
): boolean {
  return targetIds.some((id) => overrides[id]?.debugTools === true && hasOpenedView(id))
}
