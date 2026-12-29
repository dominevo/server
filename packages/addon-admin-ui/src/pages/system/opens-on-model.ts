/**
 * What an opened notification can show first (planning#1715): which choices a rule and one of its
 * destinations can make, and why the others are not possible. The hub judges each notification
 * again when it sends it (`opens-on-field.ts` of the notification centre); this only says, while
 * the rule is written, what it could never honour.
 *
 * What the form cannot know is not called impossible: devices that have not been read yet, the
 * camera a sensor is linked to, the pictures an alarm takes from the rule that set it off.
 */
import {
  type NcTargetAttachment,
  type NcTargetOverride,
  type NcTargetOverrides,
  type NotificationOpensOn,
  ruleKindHasPictures,
  ruleKindOf,
  ruleKindSpec,
  targetAttachmentAllows,
} from '@dominevo/types'
import type { NcRuleFormState } from './rule-form-state'
import { projectRuleScope } from './rule-scope-model'

/** Why a choice is not possible; each has its sentence in the catalogue. */
export type OpensOnReason =
  | 'liveAll'
  | 'liveNone'
  | 'clipOff'
  | 'clipNever'
  | 'clipDestination'
  | 'debugRule'
  | 'debugDestination'
  | 'debugNothing'

export type OpensOnBlock =
  | { readonly reason: OpensOnReason }
  | { readonly reason: 'liveMany'; readonly count: number }

/** The choices that are not possible, each with its reason. */
export type OpensOnBlocks = Readonly<Partial<Record<NotificationOpensOn, OpensOnBlock>>>

type MovingMedia = 'video' | 'gif'

/** What a rule offers to open on, before its destinations are looked at. */
export interface OpensOnRule {
  readonly live: OpensOnBlock | undefined
  readonly clip: OpensOnBlock | undefined
  /** The moving pictures it sends; what one destination takes of them is judged there. */
  readonly sends: readonly MovingMedia[]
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
  live: { reason: 'liveNone' },
  clip: { reason: 'clipNever' },
  sends: [],
  hasBoxes: false,
}

const CAMERA_TYPE = 'camera'
const BOTH: readonly MovingMedia[] = ['video', 'gif']

function several(count: number): OpensOnBlock | undefined {
  return count > 1 ? { reason: 'liveMany', count } : undefined
}

/** `cameras` undefined = the devices were not read yet: a chosen device may be one. */
function liveOfChosen(
  chosen: readonly number[],
  cameras: ReadonlySet<number> | undefined,
): OpensOnBlock | undefined {
  const count = chosen.filter((id) => cameras?.has(id) ?? true).length
  return count === 0 ? { reason: 'liveNone' } : several(count)
}

type EventRuleForm = Pick<
  NcRuleFormState,
  'delivery' | 'conditions' | 'deviceScope' | 'mediaGif' | 'mediaClip'
>

function liveOfEventRule(
  form: EventRuleForm,
  cameras: ReadonlySet<number> | undefined,
): OpensOnBlock | undefined {
  const kind = ruleKindOf(form)
  if (kind === 'system' || kind === 'alarm' || kind === 'mixed') return { reason: 'liveNone' }
  if (kind === 'device-events') {
    const about = form.conditions.systemEvent
    if (about?.deviceIds !== undefined) return liveOfChosen(about.deviceIds, cameras)
    const covers = about?.deviceTypes?.includes(CAMERA_TYPE) ?? true
    return { reason: covers ? 'liveAll' : 'liveNone' }
  }
  const { include, exclude } = projectRuleScope(form.deviceScope)
  if (include !== undefined) {
    const block = liveOfChosen(include, cameras)
    // The camera a sensor is linked to is not on this form.
    return kind === 'sensor' && block?.reason === 'liveNone' ? undefined : block
  }
  if (exclude === undefined || cameras === undefined) return { reason: 'liveAll' }
  return several([...cameras].filter((id) => !exclude.includes(id)).length)
}

export function eventRuleOpensOn(
  form: EventRuleForm,
  cameras: ReadonlySet<number> | undefined,
): OpensOnRule {
  const spec = ruleKindSpec(ruleKindOf(form))
  const own: readonly MovingMedia[] = [
    ...(form.mediaClip ? (['video'] as const) : []),
    ...(form.mediaGif ? (['gif'] as const) : []),
  ]
  const sends = spec.carriesMedia ? own : spec.deliversSourceRulePictures ? BOTH : []
  const clipReason: OpensOnReason = spec.carriesMedia ? 'clipOff' : 'clipNever'
  return {
    live: liveOfEventRule(form, cameras),
    clip: sends.length > 0 ? undefined : { reason: clipReason },
    sends,
    hasBoxes: ruleKindHasPictures(spec),
  }
}

/** A timelapse delivers the video it made, whatever its preview is; it has no boxes. */
export function timelapseOpensOn(deviceIds: readonly number[]): OpensOnRule {
  return { live: several(deviceIds.length), clip: undefined, sends: ['video'], hasBoxes: false }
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

/** `debugOn`: at least one destination of the rule has its debug tools on. */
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

export function anyDebugTools(targetIds: readonly string[], overrides: NcTargetOverrides): boolean {
  return targetIds.some((id) => overrides[id]?.debugTools === true)
}
