/**
 * nc-rule-extras — the rule editor's sections beyond name / cameras / classes / notifiers, in the viewer's
 * section order: the notification (priority, picture, the title and body templates, the snooze buttons) and
 * the advanced part (cooldown, active hours). Pure: the draft, how it reads from a stored rule, whether it
 * changed, what it blocks, and the exact `nc.createRule` / `nc.updateRule` fields it produces, always
 * through the cap's own schemas (`NcViewerRule`, `NcRuleUpdateInputSchema`).
 *
 * A key the editor does not own rides through untouched: a patch that names `throttle` or `media` REPLACES
 * it, so each is sent as the stored value with only the authored fields changed. A key that has no empty
 * value on the wire (`template`, `schedule`, `snoozeOptions`, `snoozeAllowGlobal`) is removed through the
 * update's `clear` list, never by sending it empty.
 */
import { NC_DEFAULT_SNOOZE_MINUTES } from '@dominevo/types/client'
import type { NcViewerRule } from './nc-model.js'

export type NcMediaImage = NonNullable<NcViewerRule['media']['image']>
export type NcThrottleScope = NcViewerRule['throttle']['scope']
export type NcScheduleValue = NonNullable<NcViewerRule['schedule']>
export type NcScheduleWindow = NcScheduleValue['windows'][number]
export type NcTargetOverrides = NonNullable<NcViewerRule['targetOverrides']>
export type NcTargetOverride = NcTargetOverrides[string]
export type NcRuleClearKey = 'template' | 'schedule' | 'snoozeOptions' | 'snoozeAllowGlobal'

export const NC_PRIORITIES: readonly number[] = [1, 2, 3, 4, 5]
export const NC_MEDIA_IMAGES: readonly NcMediaImage[] = ['scene-boxes', 'crop', 'clean', 'none']
/** The snooze durations a button may offer, minutes; the rule keeps at most {@link SNOOZE_BUTTONS_MAX}. */
export const SNOOZE_BUTTON_CHOICES: readonly number[] = [5, 10, 15, 30, 60, 120, 240, 480]
export const SNOOZE_BUTTONS_MAX = 4
/** The cooldown choices, seconds. A stored value that is none of them is kept and shown as one more. */
export const COOLDOWN_CHOICES: readonly number[] = [0, 15, 30, 60, 120, 300, 900, 1800, 3600]
export const DEFAULT_PRIORITY = 3
export const DEFAULT_COOLDOWN_SEC = 60
export const DEFAULT_SCOPE: NcThrottleScope = 'rule-device'
/** A new active-hours window: weekdays, 08:00 to 18:00. */
export const NEW_WINDOW: NcScheduleWindow = {
  days: [1, 2, 3, 4, 5],
  startMinute: 480,
  endMinute: 1080,
}

/** What the editor authors of one target's override: its own priority, texts, and whether it gets buttons. */
export interface TargetOverrideDraft {
  readonly priority: number | undefined
  readonly title: string
  readonly body: string
  /** `true` = no buttons for this target. */
  readonly noActions: boolean
}

export const EMPTY_OVERRIDE: TargetOverrideDraft = {
  priority: undefined,
  title: '',
  body: '',
  noActions: false,
}

export interface RuleExtras {
  /** Per-target settings of the person's own notifiers, by target id. */
  readonly overrides: Readonly<Record<string, TargetOverrideDraft>>
  readonly priority: number
  readonly cooldownSec: number
  readonly scope: NcThrottleScope
  /** `undefined` = the rule never chose; the hub picks the kind's default picture. */
  readonly image: NcMediaImage | undefined
  readonly gif: boolean
  readonly showSubjectPath: boolean
  readonly title: string
  readonly body: string
  /** Always a list in the editor; the hub's default list when the rule had none. */
  readonly snoozeOptions: readonly number[]
  readonly snoozeAllowGlobal: boolean
  /** `undefined` = always active. */
  readonly schedule: NcScheduleValue | undefined
}

export const EMPTY_EXTRAS: RuleExtras = {
  overrides: {},
  priority: DEFAULT_PRIORITY,
  cooldownSec: DEFAULT_COOLDOWN_SEC,
  scope: DEFAULT_SCOPE,
  image: undefined,
  gif: false,
  showSubjectPath: false,
  title: '',
  body: '',
  snoozeOptions: NC_DEFAULT_SNOOZE_MINUTES,
  snoozeAllowGlobal: false,
  schedule: undefined,
}

export function overrideFromStored(stored: NcTargetOverride | undefined): TargetOverrideDraft {
  return {
    priority: stored?.priority,
    title: stored?.template?.title ?? '',
    body: stored?.template?.body ?? '',
    noActions: stored?.actions === false,
  }
}

export function extrasFromRule(rule: NcViewerRule): RuleExtras {
  const overrides: Record<string, TargetOverrideDraft> = {}
  for (const [id, stored] of Object.entries(rule.targetOverrides ?? {})) {
    overrides[id] = overrideFromStored(stored)
  }
  return {
    overrides,
    priority: rule.priority,
    cooldownSec: rule.throttle.cooldownSec,
    scope: rule.throttle.scope,
    image: rule.media.image,
    gif: rule.media.gif === true,
    showSubjectPath: rule.media.showSubjectPath === true,
    title: rule.template?.title ?? '',
    body: rule.template?.body ?? '',
    snoozeOptions: rule.snoozeOptions ?? NC_DEFAULT_SNOOZE_MINUTES,
    snoozeAllowGlobal: rule.snoozeAllowGlobal === true,
    schedule: rule.schedule,
  }
}

export function isOverrideEmpty(o: TargetOverrideDraft): boolean {
  return o.priority === undefined && o.title.trim() === '' && o.body.trim() === '' && !o.noActions
}

function sameOverride(a: TargetOverrideDraft, b: TargetOverrideDraft): boolean {
  return (
    a.priority === b.priority &&
    a.title.trim() === b.title.trim() &&
    a.body.trim() === b.body.trim() &&
    a.noActions === b.noActions
  )
}

function sameOverrides(
  a: Readonly<Record<string, TargetOverrideDraft>>,
  b: Readonly<Record<string, TargetOverrideDraft>>,
): boolean {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const id of ids) {
    if (!sameOverride(a[id] ?? EMPTY_OVERRIDE, b[id] ?? EMPTY_OVERRIDE)) return false
  }
  return true
}

/** One target's stored override with the authored fields replaced; the fields the editor does not own stay. */
function mergeOverride(
  stored: NcTargetOverride | undefined,
  draft: TargetOverrideDraft,
): NcTargetOverride | undefined {
  const title = draft.title.trim()
  const body = draft.body.trim()
  const merged: NcTargetOverride = {
    ...(stored?.schedule !== undefined ? { schedule: stored.schedule } : {}),
    ...(stored?.attachment !== undefined ? { attachment: stored.attachment } : {}),
    ...(draft.priority !== undefined ? { priority: draft.priority } : {}),
    ...(title !== '' || body !== ''
      ? {
          template: {
            ...(title !== '' ? { title } : {}),
            ...(body !== '' ? { body } : {}),
          },
        }
      : {}),
    ...(draft.noActions ? { actions: false } : {}),
  }
  return Object.keys(merged).length === 0 ? undefined : merged
}

/** The whole `targetOverrides` map: stored entries ride through, the own ones in `ownIds` take the draft. */
export function mergeOverrides(
  stored: NcTargetOverrides | undefined,
  draft: Readonly<Record<string, TargetOverrideDraft>>,
  ownIds: readonly string[],
): NcTargetOverrides {
  const out: Record<string, NcTargetOverride> = {}
  for (const [id, value] of Object.entries(stored ?? {})) {
    if (!ownIds.includes(id)) out[id] = value
  }
  for (const id of ownIds) {
    const merged = mergeOverride(stored?.[id], draft[id] ?? EMPTY_OVERRIDE)
    if (merged !== undefined) out[id] = merged
  }
  return out
}

export function setOverride(
  extras: RuleExtras,
  targetId: string,
  patch: Partial<TargetOverrideDraft>,
): RuleExtras {
  return {
    ...extras,
    overrides: {
      ...extras.overrides,
      [targetId]: {
        ...(extras.overrides[targetId] ?? EMPTY_OVERRIDE),
        ...patch,
      },
    },
  }
}

function sameList(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

function sameWindow(a: NcScheduleWindow, b: NcScheduleWindow): boolean {
  return a.startMinute === b.startMinute && a.endMinute === b.endMinute && sameList(a.days, b.days)
}

export function sameSchedule(
  a: NcScheduleValue | undefined,
  b: NcScheduleValue | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b
  return (
    a.invert === b.invert &&
    a.timezone === b.timezone &&
    a.windows.length === b.windows.length &&
    a.windows.every((w, i) => {
      const other = b.windows[i]
      return other !== undefined && sameWindow(w, other)
    })
  )
}

export function areExtrasDirty(draft: RuleExtras, saved: RuleExtras): boolean {
  return (
    !sameOverrides(draft.overrides, saved.overrides) ||
    draft.priority !== saved.priority ||
    draft.cooldownSec !== saved.cooldownSec ||
    draft.scope !== saved.scope ||
    draft.image !== saved.image ||
    draft.gif !== saved.gif ||
    draft.showSubjectPath !== saved.showSubjectPath ||
    draft.title.trim() !== saved.title.trim() ||
    draft.body.trim() !== saved.body.trim() ||
    !sameList(draft.snoozeOptions, saved.snoozeOptions) ||
    draft.snoozeAllowGlobal !== saved.snoozeAllowGlobal ||
    !sameSchedule(draft.schedule, saved.schedule)
  )
}

// ── Snooze buttons ─────────────────────────────────────────────────────────

/** Add or drop one duration; sorted, at most {@link SNOOZE_BUTTONS_MAX}. A full list refuses another add. */
export function toggleSnoozeMinute(held: readonly number[], minutes: number): readonly number[] {
  if (held.includes(minutes)) return held.filter((m) => m !== minutes)
  if (held.length >= SNOOZE_BUTTONS_MAX) return held
  return [...held, minutes].sort((a, b) => a - b)
}

// ── Active hours ───────────────────────────────────────────────────────────

/** `HH:MM` of a minute of the day. */
export function minuteToClock(minute: number): string {
  const h = Math.floor(minute / 60)
  const m = minute % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** The minute of the day of `H:MM` / `HH:MM`; `null` for anything else. */
export function clockToMinute(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim())
  if (match === null) return null
  const h = Number(match[1])
  const m = Number(match[2])
  return h > 23 || m > 59 ? null : h * 60 + m
}

export function setWindow(
  schedule: NcScheduleValue | undefined,
  index: number,
  window: NcScheduleWindow,
): NcScheduleValue {
  const windows = schedule?.windows ?? []
  return {
    ...schedule,
    windows: windows.map((w, i) => (i === index ? window : w)),
  }
}

export function addWindow(schedule: NcScheduleValue | undefined): NcScheduleValue {
  return { ...schedule, windows: [...(schedule?.windows ?? []), NEW_WINDOW] }
}

/** Dropping the last window drops the schedule: "always active" is the absence of one. */
export function removeWindow(
  schedule: NcScheduleValue | undefined,
  index: number,
): NcScheduleValue | undefined {
  const windows = (schedule?.windows ?? []).filter((_w, i) => i !== index)
  return windows.length === 0 || schedule === undefined ? undefined : { ...schedule, windows }
}

export function toggleDay(window: NcScheduleWindow, day: number): NcScheduleWindow {
  const days = window.days.includes(day)
    ? window.days.filter((d) => d !== day)
    : [...window.days, day].sort((a, b) => a - b)
  return { ...window, days }
}

export type ExtrasBlock = 'window-days'

/** Why the extras cannot be saved: a window with no day never opens. */
export function extrasBlock(extras: RuleExtras): ExtrasBlock | null {
  return extras.schedule?.windows.some((w) => w.days.length === 0) === true ? 'window-days' : null
}

// ── The wire fields ────────────────────────────────────────────────────────

/** What the extras add to `nc.createRule`'s rule: only what differs from what the hub would pick. */
export function extrasForCreate(
  extras: RuleExtras,
  ownIds: readonly string[] = [],
): Partial<
  Pick<
    NcViewerRule,
    | 'priority'
    | 'throttle'
    | 'media'
    | 'template'
    | 'snoozeOptions'
    | 'snoozeAllowGlobal'
    | 'schedule'
    | 'targetOverrides'
  >
> {
  const overrides = mergeOverrides(undefined, extras.overrides, ownIds)
  const title = extras.title.trim()
  const body = extras.body.trim()
  return {
    ...(Object.keys(overrides).length > 0 ? { targetOverrides: overrides } : {}),
    ...(extras.priority !== DEFAULT_PRIORITY ? { priority: extras.priority } : {}),
    ...(extras.cooldownSec !== DEFAULT_COOLDOWN_SEC || extras.scope !== DEFAULT_SCOPE
      ? { throttle: { cooldownSec: extras.cooldownSec, scope: extras.scope } }
      : {}),
    ...(extras.image !== undefined || extras.gif || extras.showSubjectPath
      ? {
          media: {
            ...(extras.image !== undefined ? { image: extras.image } : {}),
            ...(extras.gif ? { gif: true } : {}),
            ...(extras.showSubjectPath ? { showSubjectPath: true } : {}),
          },
        }
      : {}),
    ...(title !== '' || body !== ''
      ? {
          template: {
            ...(title !== '' ? { title } : {}),
            ...(body !== '' ? { body } : {}),
          },
        }
      : {}),
    ...(!sameList(extras.snoozeOptions, NC_DEFAULT_SNOOZE_MINUTES)
      ? { snoozeOptions: [...extras.snoozeOptions] }
      : {}),
    ...(extras.snoozeAllowGlobal ? { snoozeAllowGlobal: true } : {}),
    ...(extras.schedule !== undefined ? { schedule: extras.schedule } : {}),
  }
}

export interface ExtrasPatch {
  readonly patch: Partial<
    Pick<
      NcViewerRule,
      | 'priority'
      | 'throttle'
      | 'media'
      | 'template'
      | 'snoozeOptions'
      | 'snoozeAllowGlobal'
      | 'schedule'
      | 'targetOverrides'
    >
  >
  readonly clear: readonly NcRuleClearKey[]
}

/**
 * What the extras change on a stored rule, as a patch plus the keys to clear. Only a changed section is
 * named, so an untouched save sends nothing for it; `throttle` and `media` carry the stored value with the
 * authored fields replaced.
 */
export function extrasPatch(
  rule: NcViewerRule,
  draft: RuleExtras,
  ownIds: readonly string[] = [],
): ExtrasPatch {
  const saved = extrasFromRule(rule)
  const patch: {
    -readonly [K in keyof ExtrasPatch['patch']]: ExtrasPatch['patch'][K]
  } = {}
  const clear: NcRuleClearKey[] = []
  if (!sameOverrides(draft.overrides, saved.overrides)) {
    patch.targetOverrides = mergeOverrides(rule.targetOverrides, draft.overrides, ownIds)
  }
  if (draft.priority !== saved.priority) patch.priority = draft.priority
  if (draft.cooldownSec !== saved.cooldownSec || draft.scope !== saved.scope) {
    patch.throttle = {
      ...rule.throttle,
      cooldownSec: draft.cooldownSec,
      scope: draft.scope,
    }
  }
  if (
    draft.image !== saved.image ||
    draft.gif !== saved.gif ||
    draft.showSubjectPath !== saved.showSubjectPath
  ) {
    patch.media = {
      ...rule.media,
      ...(draft.image !== undefined ? { image: draft.image } : {}),
      gif: draft.gif,
      showSubjectPath: draft.showSubjectPath,
    }
  }
  const title = draft.title.trim()
  const body = draft.body.trim()
  if (title !== saved.title.trim() || body !== saved.body.trim()) {
    if (title === '' && body === '') clear.push('template')
    else
      patch.template = {
        ...(title !== '' ? { title } : {}),
        ...(body !== '' ? { body } : {}),
      }
  }
  if (!sameList(draft.snoozeOptions, saved.snoozeOptions)) {
    patch.snoozeOptions = [...draft.snoozeOptions]
  }
  if (draft.snoozeAllowGlobal !== saved.snoozeAllowGlobal) {
    if (draft.snoozeAllowGlobal) patch.snoozeAllowGlobal = true
    else clear.push('snoozeAllowGlobal')
  }
  if (!sameSchedule(draft.schedule, saved.schedule)) {
    if (draft.schedule === undefined) clear.push('schedule')
    else patch.schedule = draft.schedule
  }
  return { patch, clear }
}
