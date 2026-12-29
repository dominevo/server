/**
 * Whether a save leaves a rule doing what it did (planning#1662, D1301).
 *
 * An editor sends the whole rule back, with the defaults the rule never stored written out and the
 * fields that say nothing left out. So two rules are compared by what they mean, each field through
 * the resolver its reader uses. A field nobody resolves here is compared as it is stored: one added
 * later is a change until somebody says otherwise.
 */
import { isDeepStrictEqual } from 'node:util'
import {
  groupWithinSecOf,
  isRetiredClearKey,
  keepInFrontMinOfRule,
  NC_CLIP_POST_ROLL_DEFAULT_SEC,
  NC_CLIP_PRE_ROLL_DEFAULT_SEC,
  type NcConditions,
  type NcMediaPolicy,
  type NcRule,
  type NcRuleClearableKey,
  type NcRulePatch,
  NcRuleSchema,
  type NcTargetOverride,
  replacesSilenceSec,
  replacesWaitSec,
  resolveNcMediaImage,
  ruleGroupingApplies,
  ruleKindOf,
  ruleKindSpec,
} from '@dominevo/types'
import { patchedMedia } from './primary-camera.js'
import { mergedConditions } from './service-value-merge.js'

/** What the media policy says an absent `clipSpeed` plays at. */
const CLIP_SPEED_DEFAULT = 2

/** What a rule is called, whether it is on, and what the hub writes itself: none is what it does. */
const NOT_WHAT_IT_DOES = [
  'name',
  'enabled',
  'tags',
  'tagIds',
  'id',
  'createdBy',
  'createdAt',
  'updatedAt',
] as const satisfies readonly (keyof NcRule)[]

type Said = Readonly<Record<string, unknown>>

/** Without the keys that say nothing: absent, or an empty record or list. */
function said(value: Said): Said | undefined {
  const kept = Object.entries(value).filter(
    ([, inner]) =>
      inner !== undefined &&
      inner !== null &&
      !(typeof inner === 'object' && Object.keys(inner).length === 0),
  )
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/** A blank title is no title; a blank body is one, and changes what is drawn beside it. */
const wordsOf = (template: NcRule['template']): Said | undefined =>
  said({ title: template?.title?.trim() || undefined, body: template?.body?.trim() })

/** Nobody named is as good as no list; elsewhere a list of nothing is a choice, and stays one. */
const namesOf = (ids: readonly string[] = []): readonly string[] | undefined =>
  ids.length === 0 ? undefined : ids.toSorted()

/** A knob nothing reads is left out: a roll with no footage, a transport with no live view. */
function mediaOf(media: NcMediaPolicy, rule: NcRule): Said {
  const {
    image: _image,
    gif: _gif,
    clip: _clip,
    audio: _audio,
    live: _live,
    liveTransport: _liveTransport,
    liveProfile: _liveProfile,
    devices: _devices,
    clipPreRollSec: _clipPreRollSec,
    clipPostRollSec: _clipPostRollSec,
    clipSpeed: _clipSpeed,
    profile: _profile,
    linkedCameras: _linkedCameras,
    wakeSleepingCamera: _wakeSleepingCamera,
    primaryCameras: _primaryCameras,
    ...unresolved
  } = media
  const kind = ruleKindOf(rule)
  const devices = media.devices !== false
  if (!ruleKindSpec(kind).carriesMedia) return { ...unresolved, devices }
  const image = resolveNcMediaImage(media, kind)
  const isPlayed = media.gif === true || media.clip === true
  const isCut = isPlayed || media.audio === true
  return {
    ...unresolved,
    image,
    devices,
    gif: media.gif === true,
    clip: media.clip === true,
    audio: media.audio === true,
    live: media.live === true,
    ...(media.live === true
      ? { liveTransport: media.liveTransport ?? 'webrtc', liveProfile: media.liveProfile }
      : {}),
    ...(isPlayed
      ? { profile: media.profile, clipSpeed: media.clipSpeed ?? CLIP_SPEED_DEFAULT }
      : {}),
    ...(isCut
      ? {
          clipPreRollSec: media.clipPreRollSec ?? NC_CLIP_PRE_ROLL_DEFAULT_SEC,
          clipPostRollSec: media.clipPostRollSec ?? NC_CLIP_POST_ROLL_DEFAULT_SEC,
        }
      : {}),
    ...(kind === 'sensor' && image !== 'none'
      ? {
          // Absent follows the cluster default: a choice of its own, equal to neither mode.
          linkedCameras: media.linkedCameras ?? 'cluster default',
          primaryCameras: (media.primaryCameras ?? []).toSorted((a, b) => a.deviceId - b.deviceId),
          wakeSleepingCamera: media.wakeSleepingCamera !== false,
        }
      : {}),
  }
}

function overrideOf({ template, actions, debugTools, opensOn, ...rest }: NcTargetOverride): Said {
  return {
    ...rest,
    template: wordsOf(template),
    ...(actions === false ? { actions } : {}),
    ...(debugTools === true ? { debugTools } : {}),
    // `null` says something: this one opens as without a choice, whatever the rule says.
    ...(opensOn !== undefined ? { opensOn: opensOn ?? 'first attachment' } : {}),
  }
}

/** The condition itself is judged apart (`service-value-guard.ts`), but for what it does unanswered. */
function conditionsOf({ serviceValue, ...others }: NcConditions): Said {
  return { ...others, whenUnknown: serviceValue?.whenUnknown }
}

function meaningOf(rule: NcRule): Said {
  const { throttle, template, replaces, confirm } = rule
  const others = Object.entries(rule).filter(
    ([key]) => !NOT_WHAT_IT_DOES.some((known) => known === key),
  )
  return {
    ...Object.fromEntries(others),
    conditions: conditionsOf(rule.conditions),
    media: mediaOf(rule.media, rule),
    throttle: { ...throttle, granularity: throttle.granularity ?? 'per-class' },
    // who is notified, not in which order
    targets: rule.targets
      .map(({ params, ...target }) => ({ ...target, params: said(params ?? {}) }))
      .toSorted((a, b) => (a.targetId < b.targetId ? -1 : 1)),
    targetUsers: namesOf(rule.targetUsers),
    disabledTargetIds: namesOf(rule.disabledTargetIds),
    targetOverrides: said(
      Object.fromEntries(
        Object.entries(rule.targetOverrides ?? {}).map(([id, own]) => [id, said(overrideOf(own))]),
      ),
    ),
    template: wordsOf(template),
    actions: said(rule.actions ?? {}),
    replaces:
      replaces === undefined
        ? undefined
        : {
            ruleIds: replaces.ruleIds.toSorted(),
            waitSec: replacesWaitSec(replaces),
            silenceSec: replacesSilenceSec(replaces),
          },
    confirm: confirm?.enabled === true ? confirm : undefined,
    systemEventDelivery: rule.systemEventDelivery ?? { mode: 'instant' },
    groupingSec: ruleGroupingApplies(rule) ? rule.groupingSec : undefined,
    groupWithinSec: groupWithinSecOf(rule),
    keepInFrontMin: keepInFrontMinOfRule(rule),
    snoozeAllowGlobal: rule.snoozeAllowGlobal === true,
    offerAlertAction: rule.offerAlertAction !== false,
  }
}

/** As stored: `undefined`, `null` and an absent key are one. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain)
  if (value === null || typeof value !== 'object') return value ?? undefined
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, inner]): [string, unknown][] => {
      const read = plain(inner)
      return read === undefined ? [] : [[key, read]]
    }),
  )
}

/** Does the rule still do the same once this patch is merged over it, as the store merges it? */
export function doesTheSame(
  existing: NcRule,
  patch: NcRulePatch,
  clear: readonly NcRuleClearableKey[],
): boolean {
  // Clearing a field of an older release may take the window it stood for with it.
  if (existing.groupingSec !== undefined && clear.some((key) => isRetiredClearKey(key)))
    return false
  const cleared: ReadonlySet<string> = new Set(clear)
  const asked = Object.entries(patch).filter(
    ([key, value]) => value !== undefined && !NOT_WHAT_IT_DOES.some((known) => known === key),
  )
  const merged = NcRuleSchema.safeParse({
    ...Object.fromEntries(Object.entries(existing).filter(([key]) => !cleared.has(key))),
    ...Object.fromEntries(asked),
    ...(patch.media === undefined ? {} : { media: patchedMedia(patch.media, existing.media) }),
    conditions:
      patch.conditions === undefined
        ? existing.conditions
        : mergedConditions(patch.conditions, existing.conditions),
  })
  if (!merged.success) return false
  // A field the schema does not know, or a value it reads as nothing, is not one that says nothing.
  const read = new Map<string, unknown>(Object.entries(merged.data))
  const isDropped = asked.some(
    ([key, value]) => plain(value) !== undefined && plain(read.get(key)) === undefined,
  )
  if (isDropped) return false
  return isDeepStrictEqual(plain(meaningOf(existing)), plain(meaningOf(merged.data)))
}
