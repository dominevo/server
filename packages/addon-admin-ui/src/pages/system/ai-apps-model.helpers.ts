/**
 * The model people's apps are served with (`ai-assist` policy): what a Save writes.
 *
 * Pure. The page never decides whether a profile is an online service: that is the hub's verdict
 * on the profile it STORED, so a profile picked but not saved yet has no known reach here.
 */
import type { AiAssistPolicyView, AiAssistPolicyWrite } from '@dominevo/types'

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

/**
 * An online profile the hub names no destination for: an address it cannot read (no scheme,
 * say), a provider type it does not know, a node profile with no node. There is nothing to allow
 * and the hub would refuse the switch.
 */
export function destinationUnknown(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return onlineSwitchShown(read, draft) && read.verdict.destination === null
}

/** The switch position the operator is looking at. */
export function draftAllowCloud(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return draft.allowCloud ?? read.policy.allowCloud
}

function nextAllowCloud(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  // Another profile starts without the permission: allowing one online service is not allowing
  // the next, and the hub would bind a permission sent with the new choice to it.
  if (!isStoredProfile(read, draft)) return false
  // No switch, nothing to say: the hub's answer goes back as read. There is no dormant permission
  // for the page to withdraw: the hub itself withdraws one whose destination no longer matches,
  // so a profile that moved reads off here and stays off when it moves back.
  if (!onlineSwitchShown(read, draft)) return read.policy.allowCloud
  // Nothing was shown, so nothing is allowed; turning it off stays possible.
  return draftAllowCloud(read, draft) && read.verdict.destination !== null
}

/** Whether the switch can be moved: one that would turn on with no destination cannot. */
export function onlineSwitchLocked(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return destinationUnknown(read, draft) && !draftAllowCloud(read, draft)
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
 * the page does not edit (the limits) goes back exactly as read. With the switch on it carries
 * the destination this read showed, fingerprint included: the hub refuses the save when anything
 * the fingerprint covers differs by then, so nobody allows a destination they did not see.
 */
export function nextAppsPolicy(
  read: AiAssistPolicyView,
  draft: AppsModelDraft,
): AiAssistPolicyWrite | null {
  const picked = draftProfileId(read, draft)
  // An empty option value is the DOM's only "nothing"; the cap spells it `null`.
  const profileId = picked === '' ? null : picked
  const allowCloud = nextAllowCloud(read, draft)
  if (profileId === read.policy.profileId && allowCloud === read.policy.allowCloud) return null
  return {
    ...read.policy,
    profileId,
    allowCloud,
    cloudDestination: allowCloud ? read.verdict.destination : null,
  }
}

export type AppsModelTone = 'muted' | 'warning' | 'danger'

export interface AppsModelLine {
  readonly key: string
  readonly fallback: string
  readonly tone: AppsModelTone
  /** What the sentence names: the address the text goes to. */
  readonly values?: Readonly<Record<string, string>>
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
  if (blockedBy === 'secret-unavailable') {
    // Unknown, not "off": the hub cannot say where the text would go until the keychain opens.
    return {
      key: 'ai.appsSecretUnavailable',
      fallback:
        "A stored secret of this model's provider cannot be read, so apps are not served and nothing can be allowed: unlock the keychain on System → Secrets.",
      tone: 'warning',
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
  const on = draftAllowCloud(read, draft)
  if (read.verdict.destination === null) {
    return {
      key: 'ai.appsDestinationUnknown',
      fallback:
        "Where this model sends text cannot be determined, so an online service cannot be allowed: check the model's settings.",
      tone: 'warning',
    }
  }
  const address = read.verdict.destination.address
  // A provider type the hub knows no address for is still "an online service", in the same line.
  if (address === null) {
    return on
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
  return on
    ? {
        key: 'ai.appsTextOnlineAt',
        fallback: "On: people's text leaves your home and goes to {{address}}.",
        tone: 'muted',
        values: { address },
      }
    : {
        key: 'ai.appsOnlineNotAllowedAt',
        fallback:
          "Off: apps are not served. Turn it on and people's text leaves your home for {{address}}.",
        tone: 'warning',
        values: { address },
      }
}
