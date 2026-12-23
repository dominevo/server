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
  // Another profile starts without the permission: allowing one online service is not allowing the next.
  if (!isStoredProfile(read, draft)) return false
  // No switch was drawn, so nothing the operator did can have changed it.
  if (!onlineSwitchShown(read, draft)) return read.policy.allowCloud
  return draftAllowCloud(read, draft)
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

/** The one sentence under the picker: where the text goes, or why apps are not served. */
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
        fallback: "People's text goes to an online service.",
        tone: 'muted',
      }
    : {
        key: 'ai.appsOnlineNotAllowed',
        fallback: 'This profile is an online service: apps are not served until you allow it.',
        tone: 'warning',
      }
}
