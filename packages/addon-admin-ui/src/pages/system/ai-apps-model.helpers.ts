/**
 * The model people's apps are served with (`ai-assist` policy): what a Save writes.
 *
 * Pure. This card edits the FIRST model of the hub's ordered list; the others go back as they were
 * read. The page never decides whether a profile is an online service: that is the hub's verdict,
 * which covers every profile it stores, picked or not.
 */
import type {
  AiAssistDestination,
  AiAssistPolicyView,
  AiAssistPolicyWrite,
  AiAssistProfileVerdict,
  AiFeatureWord,
  AiModelRef,
} from '@dominevo/types'

/** What the one model for apps may do in the home. */
const HOME_WORDS: readonly AiFeatureWord[] = ['home-questions', 'home-changes']

export const APPS_POLICY_KEY = ['aiAssist', 'getPolicy'] as const

/** The edits held until Save; `model` is the picker's value, a stored reference or '' for None. */
export interface AppsModelDraft {
  readonly model?: AiModelRef | ''
  /** `undefined` = the switch was not moved for this pick. */
  readonly allowOnline?: boolean | undefined
}

function chatList(read: AiAssistPolicyView): readonly AiModelRef[] {
  return read.policy.automatic['chat'] ?? []
}

function verdictOf(
  read: AiAssistPolicyView,
  model: AiModelRef | '',
): AiAssistProfileVerdict | undefined {
  return read.verdict.profiles.find((verdict) => verdict.model === model)
}

/** The picker's value for `read` with `draft` over it ('' = None). */
export function draftModel(read: AiAssistPolicyView, draft: AppsModelDraft): AiModelRef | '' {
  return draft.model ?? chatList(read)[0] ?? ''
}

function pickedVerdict(
  read: AiAssistPolicyView,
  draft: AppsModelDraft,
): AiAssistProfileVerdict | undefined {
  return verdictOf(read, draftModel(read, draft))
}

/** The switch exists only for a profile the hub called online. */
export function onlineSwitchShown(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return pickedVerdict(read, draft)?.reach === 'hub-cloud'
}

/**
 * An online profile the hub names no destination for: an address it cannot read (no scheme,
 * say), a provider type it does not know, a node profile with no node. There is nothing to allow
 * and the hub would refuse the switch.
 */
export function destinationUnknown(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return onlineSwitchShown(read, draft) && pickedVerdict(read, draft)?.destination === null
}

/** The switch position the operator is looking at. A permission is never carried to another pick. */
export function draftAllowOnline(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return draft.allowOnline ?? pickedVerdict(read, draft)?.onlinePermitted ?? false
}

/** Whether the switch can be moved: one that would turn on with no destination cannot. */
export function onlineSwitchLocked(read: AiAssistPolicyView, draft: AppsModelDraft): boolean {
  return destinationUnknown(read, draft) && !draftAllowOnline(read, draft)
}

/**
 * What the hub's verdict was computed from, as far as the page can see it: a change here means
 * the verdict in hand is about a profile that is no longer what it was. `undefined` = not read yet.
 */
export function verdictInputsKey(inputs: readonly unknown[] | undefined): string | undefined {
  return inputs === undefined ? undefined : JSON.stringify(inputs)
}

/** A model further down that the hub would refuse the save for: the rest of the list is kept. */
function staysListed(read: AiAssistPolicyView, model: AiModelRef): boolean {
  const blockedBy = verdictOf(read, model)?.blockedBy
  return (
    blockedBy !== 'profile-missing' &&
    blockedBy !== 'cloud-not-allowed' &&
    blockedBy !== 'quota-not-declared' &&
    blockedBy !== 'ability-off'
  )
}

/** The chat list a Save writes, or `null` when this card has nothing to say. */
function nextChat(read: AiAssistPolicyView, draft: AppsModelDraft): readonly AiModelRef[] | null {
  const before = chatList(read)
  const picked = draftModel(read, draft)
  const others = before.slice(1).filter((model) => model !== picked && staysListed(read, model))
  if (picked === '') return before.length === 0 ? null : []
  const isFirst = picked === before[0]
  if (!onlineSwitchShown(read, draft)) return isFirst ? null : [picked, ...others]
  const permitted = pickedVerdict(read, draft)?.onlinePermitted === true
  if (!draftAllowOnline(read, draft)) {
    // Switched off, it leaves the list. One that never had the permission has nothing to save.
    return isFirst && permitted ? others : null
  }
  if (isFirst && permitted) return null
  // Nothing was shown, so nothing is allowed.
  return destinationUnknown(read, draft) ? null : [picked, ...others]
}

function shownDestinations(
  read: AiAssistPolicyView,
  chat: readonly AiModelRef[],
  picked: AiModelRef | '',
): Record<AiModelRef, AiAssistDestination> {
  const listed = new Set(Object.values({ ...read.policy.automatic, chat }).flat())
  return Object.fromEntries(
    read.verdict.profiles.flatMap(({ model, reach, destination, onlinePermitted }) =>
      reach === 'hub-cloud' &&
      destination !== null &&
      listed.has(model) &&
      (model === picked || onlinePermitted)
        ? [[model, destination]]
        : [],
    ),
  )
}

/**
 * The whole policy a Save writes, or `null` when nothing differs from what was read. Everything
 * the page does not edit goes back exactly as read. An online model carries the destination this
 * read showed, fingerprint included: the hub refuses the save when anything the fingerprint covers
 * differs by then, so nobody allows a destination they did not see. A model picked here may also
 * answer about the home and propose changes there, as the one model for apps always could.
 */
export function nextAppsPolicy(
  read: AiAssistPolicyView,
  draft: AppsModelDraft,
): AiAssistPolicyWrite | null {
  const chat = nextChat(read, draft)
  if (chat === null) return null
  const picked = draftModel(read, draft)
  const { policy } = read
  const joins = picked !== '' && !chatList(read).includes(picked) && chat.includes(picked)
  return {
    ...policy,
    automatic: { ...policy.automatic, chat: [...chat] },
    features: joins ? { ...policy.features, [picked]: [...HOME_WORDS] } : policy.features,
    onlineDestinations: shownDestinations(read, chat, chat.includes(picked) ? picked : ''),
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
  if (draftModel(read, draft) === '') {
    return { key: 'ai.appsNotServed', fallback: 'Apps are not served by this hub.', tone: 'muted' }
  }
  const verdict = pickedVerdict(read, draft)
  if (verdict === undefined) {
    // A profile made since the policy was read.
    return {
      key: 'ai.appsSaveToKnow',
      fallback: 'Save to see where the text goes with this profile.',
      tone: 'muted',
    }
  }
  const { reach, blockedBy, destination } = verdict
  if (blockedBy === 'profile-missing' || reach === null) {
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
  if (blockedBy === 'ability-off') {
    return {
      key: 'ai.appsChatOff',
      fallback: 'Answering is switched off for this profile: apps are not served with it.',
      tone: 'warning',
    }
  }
  if (blockedBy === 'quota-not-declared') {
    return {
      key: 'ai.appsQuotaNotDeclared',
      fallback:
        'This account is for its free quota only and none is declared: apps are not served with it.',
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
  const on = draftAllowOnline(read, draft)
  if (destination === null) {
    return {
      key: 'ai.appsDestinationUnknown',
      fallback:
        "Where this model sends text cannot be determined, so an online service cannot be allowed: check the model's settings.",
      tone: 'warning',
    }
  }
  const address = destination.address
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
