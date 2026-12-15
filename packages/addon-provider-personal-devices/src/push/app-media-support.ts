import type { CanonicalNotification } from './push-payload.js'

/** The first app version that opens an `AUDIO:` entry and a payload of up to 8 media entries. */
export const AUDIO_MIN_APP_VERSION = '0.1.83'
/** What an app older than {@link AUDIO_MIN_APP_VERSION} can hold: four entries, no audio. */
export const LEGACY_MAX_MEDIA = 4

type Attachment = NonNullable<CanonicalNotification['attachments']>[number]

/** `0.1.83` to `[0,1,83]`; null for an empty or unparseable version (an unknown app counts as old). */
function parseVersion(version: string): readonly number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  if (match === null) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** True only for a version that parses and is at least `minimum`. */
function appAtLeast(appVersion: string, minimum: string): boolean {
  const have = parseVersion(appVersion)
  const need = parseVersion(minimum)
  if (have === null || need === null) return false
  for (let i = 0; i < need.length; i += 1) {
    const a = have[i] ?? 0
    const b = need[i] ?? 0
    if (a !== b) return a > b
  }
  return true
}

/** True only for a version that parses and is at least {@link AUDIO_MIN_APP_VERSION}. */
export function appOpensAudio(appVersion: string): boolean {
  return appAtLeast(appVersion, AUDIO_MIN_APP_VERSION)
}

/**
 * The first native release with the notification extension's typed actions (`{t, v}`,
 * planning#1263), compared as a version (>=). The app reports its native runtimeVersion:
 * 0.1.104 is the binary that exists today, and 0.1.105 is OTA-only and never reported by a
 * binary, so every native release above 0.1.104 qualifies. An older extension DROPS an action
 * it cannot parse (`droppedActionCount`), so a phone below this gets the signed URL buttons.
 */
export const TYPED_ACTIONS_MIN_APP_VERSION = '0.1.105'

/** True only for a version that parses and is at least {@link TYPED_ACTIONS_MIN_APP_VERSION}. */
export function appAnswersTypedActions(appVersion: string): boolean {
  return appAtLeast(appVersion, TYPED_ACTIONS_MIN_APP_VERSION)
}

function isLive(attachment: Attachment): boolean {
  return attachment.mediaType === 'live' || attachment.mediaType === 'live-grant'
}

/** What a restriction took off one phone's notification, for the log. */
export interface WithheldMedia {
  readonly audio: number
  readonly overflow: number
}

export interface AppRestricted {
  readonly notification: CanonicalNotification
  readonly withheld: WithheldMedia
}

/**
 * The notification as a phone running `appVersion` can open it. An app below
 * {@link AUDIO_MIN_APP_VERSION} (or one that never reported a version) gets no audio entry and at
 * most {@link LEGACY_MAX_MEDIA} media entries, cut from the tail; the live entries are not media.
 */
export function restrictForApp(
  notification: CanonicalNotification,
  appVersion: string,
): AppRestricted {
  const none: WithheldMedia = { audio: 0, overflow: 0 }
  const attachments = notification.attachments ?? []
  if (appOpensAudio(appVersion) || attachments.length === 0) return { notification, withheld: none }
  let audio = 0
  let overflow = 0
  let media = 0
  const kept: Attachment[] = []
  for (const attachment of attachments) {
    if (attachment.mediaType === 'audio') {
      audio += 1
      continue
    }
    if (!isLive(attachment)) {
      media += 1
      if (media > LEGACY_MAX_MEDIA) {
        overflow += 1
        continue
      }
    }
    kept.push(attachment)
  }
  if (audio === 0 && overflow === 0) return { notification, withheld: none }
  return { notification: { ...notification, attachments: kept }, withheld: { audio, overflow } }
}
