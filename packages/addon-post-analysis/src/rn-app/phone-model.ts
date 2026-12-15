/**
 * phone-model — the "This phone" page's logic, pure: what each push state says, whether the Enable button is
 * offered, and the draft of a test notification (which media, which camera). The host (viewer API 10) owns
 * registration and the ids a test push needs; the app only describes what the person asked for.
 */
import type { KitPushState, KitTestPushInput, KitTestPushMedia } from '@dominevo/viewer-kit'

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
}

export const EMPTY_TEST_DRAFT: TestPushDraft = { media: [], cameraId: null }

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
  return { media: draft.media, cameraId: draft.media.length === 0 ? null : draft.cameraId }
}
