/**
 * The model people's apps are served with (`ai-assist` policy): what a Save writes.
 *
 * Pure. The page never decides whether a profile is an online service: that is the hub's verdict
 * on the profile it STORED, so a profile picked but not saved yet has no known reach here.
 */
import type { AiAssistPolicy, AiAssistPolicyView } from '@dominevo/types'

export const APPS_POLICY_KEY = ['aiAssist', 'getPolicy'] as const

/** The edits held until Save; `profileId` is the picker's value, '' for None. */
export interface AppsModelDraft {
  readonly profileId?: string
  readonly allowCloud?: boolean
}

/** The picker's value for the profile in `read` with `draft` over it ('' = None). */
export function draftProfileId(read: AiAssistPolicyView, draft: AppsModelDraft): string {
  return draft.profileId ?? read.policy.profileId ?? ''
}

/** Whether the pick is the profile the hub's verdict is about. */
export function isStoredProfile(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return draftProfileId(read, draft) === (read.policy.profileId ?? '')
}

/** The switch exists only for the stored profile, and only when the hub called it online. */
export function onlineSwitchShown(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return (
    isStoredProfile(read, draft) &&
    read.policy.profileId !== null &&
    read.verdict.reach === 'hub-cloud'
  )
}

/** The switch position the operator is looking at. */
export function draftAllowCloud(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return draft.allowCloud ?? read.policy.allowCloud
}

function nextAllowCloud(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  // The permission exists only next to the switch that gives it. Another profile starts without
  // it (allowing one online service is not allowing the next), and so does a stored profile the
  // hub does not call online: the hub keeps ONE permission for whatever the profile later becomes,
  // so one left behind would serve a local profile the day its address is pointed online.
  if (!onlineSwitchShown(read, draft)) return false
  return draftAllowCloud(read, draft)
}

/**
 * Whether a Save withdraws a permission nothing on the card shows: the stored choice is not an
 * online service (any more) and the permission is still stored.
 */
export function consentWithdrawnOnSave(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return isStoredProfile(read, draft) && !onlineSwitchShown(read, draft) && read.policy.allowCloud
}

/**
 * What the hub's verdict was computed from, as far as the page can see it: a change here means
 * the verdict in hand is about a profile that is no longer what it was. `undefined` = not read yet.
 */
export function verdictInputsKey(inputs: readonly unknown[] | undefined): string | undefined {
  return inputs === undefined ? undefined : JSON.stringify(inputs)
}

/**
 * The whole policy a Save writes, or `null` when nothing differs from what was read. Everything
 * the page does not edit (the limits) goes back exactly as read.
 */
export function nextAppsPolicy(
  read: AiAssistPolicyView,
  draft: AppsModelDraft,
): AiAssistPolicy | null {
  const picked = draftProfileId(read, draft)
  // An empty option value is the DOM's only "nothing"; the cap spells it `null`.
  const profileId = picked === '' ? null : picked
  const allowCloud = nextAllowCloud(read, draft)
  if (profileId === read.policy.profileId && allowCloud === read.policy.allowCloud) return null
  return { ...read.policy, profileId, allowCloud }
}

export type AppsModelTone = 'muted' | 'warning' | 'danger'

export interface AppsModelLine {
  readonly key: string
  readonly fallback: string
  readonly tone: AppsModelTone
}

/**
 * The one sentence under the picker (under the online switch, when there is one): where the text
 * goes, or why apps are not served. Next to the switch both positions say what ON does.
 */
export function appsModelLine(read: AiAssistPolicyView, draft: AppsModelDraft): AppsModelLine {
  if (draftProfileId(read, draft) === '') {
    return { key: 'ai.appsNotServed', fallback: 'Apps are not served by this hub.', tone: 'muted' }
  }
  if (!isStoredProfile(read, draft)) {
    return {
      key: 'ai.appsSaveToKnow',
      fallback: 'Save to see where the text goes with this profile.',
      tone: 'muted',
    }
  }
  const { reach, blockedBy } = read.verdict
  if (blockedBy === 'no-profile' || reach === null) {
    return {
      key: 'ai.appsProfileMissing',
      fallback: 'This profile no longer exists: apps are not served.',
      tone: 'danger',
    }
  }
  if (blockedBy === 'profile-disabled') {
    return {
      key: 'ai.appsProfileDisabled',
      fallback: 'This profile is switched off: apps are not served until it is on.',
      tone: 'warning',
    }
  }
  if (reach === 'hub-local') {
    return {
      key: 'ai.appsTextLocal',
      fallback: "People's text stays on your machines.",
      tone: 'muted',
    }
  }
  return draftAllowCloud(read, draft)
    ? {
        key: 'ai.appsTextOnline',
        fallback: "On: people's text leaves your home and goes to an online service.",
        tone: 'muted',
      }
    : {
        key: 'ai.appsOnlineNotAllowed',
        fallback:
          "Off: apps are not served. Turn it on and people's text leaves your home for an online service.",
        tone: 'warning',
      }
}
