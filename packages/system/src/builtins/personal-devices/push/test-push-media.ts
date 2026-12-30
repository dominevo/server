import type {
  Attachment,
  IScopedLogger,
  NcProduceTestMediaInput,
  NcProduceTestMediaResult,
  NcTestMediaKind,
  PersonalDeviceTestPushMedia,
  PersonalDeviceTestPushMediaReason,
} from '@dominevo/types'

/**
 * The media of a test push. The notification centre makes it (one camera, now) and answers
 * LINKS; this addon only attaches them and reports, per requested kind, what became of it.
 * A kind that is not on the push is always named with its reason, never dropped silently.
 */

/** Asks the notification centre for the media (`notificationRules.produceTestMedia`). */
export type TestMediaProducer = (
  input: NcProduceTestMediaInput,
) => Promise<NcProduceTestMediaResult>

export interface TestPushMediaPorts {
  readonly logger: IScopedLogger
  /** Absent: nothing can make media, every kind is refused `producer-unavailable`. */
  readonly testMedia?: TestMediaProducer
}

/** What one test push asks for. */
export interface TestPushMediaAsk {
  /** The phone the push goes to: the tag of every log line here. */
  readonly deviceId: number
  readonly kinds: readonly NcTestMediaKind[]
  readonly cameraDeviceId: number | null
  /** The non-admin owner of the phone the media is for; absent when that owner is an administrator. */
  readonly audienceUserId?: string
  /** Set when nothing may be asked of the producer: every kind is refused with this. */
  readonly withheld?: 'no-access'
  /**
   * Who the produced media and the live view are delivered to, admin or not: the asking user of
   * a self test, the administrator owner of an admin test. The producer defaults it to the audience.
   */
  readonly liveUserId?: string
}

/** One requested kind before the send: its link, or why there is none. */
type GatheredKind =
  | { readonly kind: NcTestMediaKind; readonly url: string }
  | {
      readonly kind: NcTestMediaKind
      readonly reason: PersonalDeviceTestPushMediaReason
    }

export interface GatheredTestMedia {
  readonly attachments: readonly Attachment[]
  readonly kinds: readonly GatheredKind[]
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function ask(
  ports: TestPushMediaPorts,
  input: TestPushMediaAsk,
  kinds: readonly NcTestMediaKind[],
  cameraDeviceId: number,
): Promise<NcProduceTestMediaResult | null> {
  if (ports.testMedia === undefined) return null
  try {
    return await ports.testMedia({
      cameraDeviceId,
      kinds: [...kinds],
      ...(input.audienceUserId !== undefined ? { audienceUserId: input.audienceUserId } : {}),
      ...(input.liveUserId !== undefined ? { liveUserId: input.liveUserId } : {}),
    })
  } catch (err: unknown) {
    ports.logger.warn('test push media: the notification centre did not answer', {
      tags: { deviceId: input.deviceId },
      meta: { cameraDeviceId, error: errorText(err) },
    })
    return null
  }
}

/** Ask for every requested kind once, in the order asked. Never throws. */
export async function gatherTestMedia(
  ports: TestPushMediaPorts,
  input: TestPushMediaAsk,
): Promise<GatheredTestMedia> {
  const kinds = [...new Set(input.kinds)]
  const { cameraDeviceId } = input
  const { withheld } = input
  const answer =
    cameraDeviceId === null || withheld !== undefined
      ? null
      : await ask(ports, input, kinds, cameraDeviceId)
  const gathered = kinds.map((kind): GatheredKind => {
    if (cameraDeviceId === null) return { kind, reason: 'camera-not-found' }
    if (withheld !== undefined) return { kind, reason: withheld }
    const item = answer?.media.find((entry) => entry.kind === kind)
    if (item === undefined) return { kind, reason: 'producer-unavailable' }
    return item.status === 'produced' ? { kind, url: item.url } : { kind, reason: item.reason }
  })
  const attachments: Attachment[] = []
  for (const item of gathered) {
    if ('url' in item) {
      // The live kind rides as a rule notification's `live-grant`: an exchange link, not media.
      attachments.push({
        mediaType: item.kind === 'live' ? 'live-grant' : item.kind,
        url: item.url,
      })
    }
  }
  return { attachments, kinds: gathered }
}

/** What the send did to the links: on the push, trimmed out of it, or never sent. */
export type TestMediaSendFate = 'attached' | 'trimmed' | 'not-sent'

/** Refusals a caller can expect: the summary stays at info when these are the only ones. */
const EXPECTED_REASONS: ReadonlySet<PersonalDeviceTestPushMediaReason> = new Set([
  'no-access',
  'not-supported',
  'busy',
])

function mediaOf(item: GatheredKind, fate: TestMediaSendFate): PersonalDeviceTestPushMedia {
  const reason = 'url' in item ? fate : item.reason
  if (reason === 'attached') return { kind: item.kind, status: 'attached' }
  return { kind: item.kind, status: 'refused', reason }
}

/**
 * The per-kind report of one test push, said in ONE line: how many kinds are on the push and
 * why each other one is not. The notification centre already said its own refusals per kind.
 */
export function reportTestMedia(
  ports: TestPushMediaPorts,
  input: TestPushMediaAsk,
  gathered: GatheredTestMedia,
  fate: TestMediaSendFate,
): PersonalDeviceTestPushMedia[] {
  const media = gathered.kinds.map((item) => mediaOf(item, fate))
  const refused = media.flatMap((item) =>
    item.status === 'refused' ? [{ kind: item.kind, reason: item.reason }] : [],
  )
  const line = {
    tags: { deviceId: input.deviceId },
    meta: { cameraDeviceId: input.cameraDeviceId, refused },
  }
  const message = `test push media: ${media.length - refused.length} of ${media.length} kinds on the push`
  if (refused.every((item) => EXPECTED_REASONS.has(item.reason))) ports.logger.info(message, line)
  else ports.logger.warn(message, line)
  return media
}
