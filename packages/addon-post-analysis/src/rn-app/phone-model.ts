/**
 * phone-model — the "This phone" page's logic, pure: what each push state says, whether the Enable button is
 * offered, and the draft of a test notification (which media, which camera). The host (viewer API 10) owns
 * registration and the ids a test push needs; the app only describes what the person asked for.
 */
import type { PersonalDeviceSendSelfTestCallInput } from '@dominevo/types'
import type {
  KitPushState,
  KitTestPushInput,
  KitTestPushMedia,
  KitTestTarget,
} from '@dominevo/viewer-kit'

/** The media a test push may carry, in the order the chips show them. */
export const PHONE_TEST_MEDIA: readonly KitTestPushMedia[] = ['image', 'gif', 'video', 'live']

export const PHONE_MEDIA_LABEL_KEYS: Readonly<Record<KitTestPushMedia, string>> = {
  image: 'app.phone.mediaImage',
  gif: 'app.phone.mediaGif',
  video: 'app.phone.mediaVideo',
  live: 'app.phone.mediaLive',
}

export type PhoneTone = 'success' | 'warning' | 'danger' | 'neutral'

export interface PhoneStateView {
  readonly labelKey: string
  readonly tone: PhoneTone
  /** The Enable button: only where asking the host's permission flow can change something. */
  readonly canEnable: boolean
}

export function phoneStateView(state: KitPushState): PhoneStateView {
  switch (state) {
    case 'unknown':
      return { labelKey: 'app.phone.state.unknown', tone: 'neutral', canEnable: false }
    case 'registered':
      return { labelKey: 'app.phone.state.registered', tone: 'success', canEnable: false }
    case 'registering':
      return { labelKey: 'app.phone.state.registering', tone: 'warning', canEnable: false }
    case 'not-asked':
      return { labelKey: 'app.phone.state.notAsked', tone: 'warning', canEnable: true }
    case 'denied':
      return { labelKey: 'app.phone.state.denied', tone: 'danger', canEnable: true }
    case 'error':
      return { labelKey: 'app.phone.state.error', tone: 'danger', canEnable: true }
    case 'unsupported':
      return { labelKey: 'app.phone.state.unsupported', tone: 'neutral', canEnable: false }
  }
}

export interface TestPushDraft {
  readonly media: readonly KitTestPushMedia[]
  readonly cameraId: number | null
  /** The group to simulate (host API 17); null: the plain test. */
  readonly bucketId?: string | null
  /** The saved server to test against (host API 18); absent or null: the active server. */
  readonly serverId?: string | null
}

export const EMPTY_TEST_DRAFT: TestPushDraft = { media: [], cameraId: null, bucketId: null }

/** Flip one medium; the result keeps the fixed chip order. */
export function toggleMedia(
  media: readonly KitTestPushMedia[],
  medium: KitTestPushMedia,
): readonly KitTestPushMedia[] {
  const next = media.includes(medium) ? media.filter((m) => m !== medium) : [...media, medium]
  return PHONE_TEST_MEDIA.filter((m) => next.includes(m))
}

/** The hint under the chips: with nothing attached, say what will be sent. Null once a medium is picked. */
export function mediaHintKey(media: readonly KitTestPushMedia[]): string | null {
  return media.length === 0 ? 'app.phone.mediaNoneHint' : null
}

/** A medium needs a camera to render from; the plain test needs none. */
export function testPushReady(draft: TestPushDraft): boolean {
  return draft.media.length === 0 || draft.cameraId !== null
}

/** What the host's `send` takes; the host adds this phone's identity. */
export function testPushInputOf(draft: TestPushDraft): KitTestPushInput {
  const base = {
    media: draft.media,
    cameraId: draft.media.length === 0 ? null : draft.cameraId,
  }
  return {
    ...base,
    ...(draft.bucketId === null || draft.bucketId === undefined
      ? {}
      : { bucketId: draft.bucketId }),
    ...serverOf(draft.serverId),
  }
}

function serverOf(serverId: string | null | undefined): {
  readonly serverId?: string
} {
  return serverId === null || serverId === undefined ? {} : { serverId }
}

/** The server picker shows only where the host lists targets (host API 18) and there is a real choice. */
export function serverPickerVisible(
  hasTargets: boolean,
  targets: readonly KitTestTarget[],
): boolean {
  return hasTargets && targets.length > 1
}

/** The target a test goes to: the pick while it is still a target, else the active one; null when nothing lists (the host takes its active server). */
export function effectiveServerId(
  targets: readonly KitTestTarget[],
  picked: string | null,
): string | null {
  const chosen = targets.find((target) => target.serverId === picked)
  return (chosen ?? targets.find((target) => target.active))?.serverId ?? null
}

/** What a test sends as `serverId`: only a visible picker chooses, so one target or an older host sends none (the host takes its active server). */
export function testServerId(
  hasTargets: boolean,
  targets: readonly KitTestTarget[],
  picked: string | null,
): string | null {
  return serverPickerVisible(hasTargets, targets) ? effectiveServerId(targets, picked) : null
}

/** The group a person can pick in the test panel. */
export interface PhoneGroupChoice {
  readonly id: string
  readonly name: string
}

/** The value of the "No group" row; a group id is never empty. */
export const NO_GROUP = ''

// --- the doorbell call simulation (host API 17), typed from `personalDeviceApp.sendSelfTestCall` -----------------

export type TestCallInput = Pick<
  PersonalDeviceSendSelfTestCallInput,
  'cameraId' | 'delaySeconds' | 'ringSeconds' | 'end'
> & { readonly serverId?: string }
export type TestCallDelay = NonNullable<PersonalDeviceSendSelfTestCallInput['delaySeconds']>
export type TestCallEnd = NonNullable<PersonalDeviceSendSelfTestCallInput['end']>
export type TestCallEndKind = TestCallEnd['kind']

export const TEST_CALL_DELAYS: readonly TestCallDelay[] = [0, 5, 10, 30]
/** Ring times offered, seconds (the cap accepts 5 to 120). */
export const TEST_CALL_RING_SECONDS: readonly number[] = [10, 20, 30, 60, 120]
/** How long into the ring a simulated end comes, seconds. */
export const TEST_CALL_END_AFTER_SECONDS: readonly number[] = [3, 5, 10, 20, 30, 60]
/** The ring a doorbell has when none is asked (`DOORBELL_CALL_RING_MS`), seconds. */
export const DEFAULT_RING_SECONDS = 30
export const TEST_CALL_END_KINDS: readonly TestCallEndKind[] = ['withdrawn', 'answered-elsewhere']
export const TEST_CALL_END_LABEL_KEYS = {
  withdrawn: 'app.phone.call.endWithdrawn',
  'answered-elsewhere': 'app.phone.call.endAnsweredElsewhere',
} satisfies Record<TestCallEndKind, string>

/** The delay a picker value names, or null: a lookup, never a cast. */
export function delayOfValue(value: string): TestCallDelay | null {
  return TEST_CALL_DELAYS.find((delay) => String(delay) === value) ?? null
}

/** The end kind a picker value names, or null. */
export function endKindOfValue(value: string): TestCallEndKind | null {
  return TEST_CALL_END_KINDS.find((kind) => kind === value) ?? null
}

/** What the test panel shows: the group picker and the call block need the host's call hook (host API 17). */
export function testPanelView(hasTestCall: boolean): {
  readonly groupPicker: boolean
  readonly callBlock: boolean
  readonly updateHint: boolean
  readonly readGroups: boolean
} {
  return {
    groupPicker: hasTestCall,
    callBlock: hasTestCall,
    updateHint: !hasTestCall,
    readGroups: hasTestCall,
  }
}

export interface TestCallDraft {
  /** Null: the first doorbell the person can see. */
  readonly cameraId: number | null
  readonly delaySeconds: TestCallDelay
  /** Null: the doorbell's own ring time. */
  readonly ringSeconds: number | null
  /** Null: the ring runs out unanswered. */
  readonly endKind: TestCallEndKind | null
  readonly endAfterSeconds: number
  /** The saved server to ring from (host API 18); absent or null: the active server. */
  readonly serverId?: string | null
}

export const EMPTY_CALL_DRAFT: TestCallDraft = {
  cameraId: null,
  delaySeconds: 0,
  ringSeconds: null,
  endKind: null,
  endAfterSeconds: 10,
}

/** A simulated end has to come before the ring runs out. */
export function testCallReady(draft: TestCallDraft): boolean {
  return (
    draft.endKind === null || draft.endAfterSeconds < (draft.ringSeconds ?? DEFAULT_RING_SECONDS)
  )
}

/** What the host's `useKitSendTestCall().send` takes; only what the person set is sent. */
export function testCallInputOf(draft: TestCallDraft): TestCallInput {
  return {
    ...(draft.cameraId === null ? {} : { cameraId: draft.cameraId }),
    delaySeconds: draft.delaySeconds,
    ...(draft.ringSeconds === null ? {} : { ringSeconds: draft.ringSeconds }),
    ...(draft.endKind === null
      ? {}
      : { end: { kind: draft.endKind, afterSeconds: draft.endAfterSeconds } }),
    ...serverOf(draft.serverId),
  }
}
