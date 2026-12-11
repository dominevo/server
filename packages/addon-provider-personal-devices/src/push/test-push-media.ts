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
  /** The non-admin owner the media is for; absent on the admin test. */
  readonly audienceUserId?: string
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
  const answer = cameraDeviceId === null ? null : await ask(ports, input, kinds, cameraDeviceId)
  const gathered = kinds.map((kind): GatheredKind => {
    if (cameraDeviceId === null) return { kind, reason: 'camera-not-found' }
    const item = answer?.media.find((entry) => entry.kind === kind)
    if (item === undefined) return { kind, reason: 'producer-unavailable' }
    return item.status === 'produced' ? { kind, url: item.url } : { kind, reason: item.reason }
  })
  const attachments: Attachment[] = []
  for (const item of gathered) {
    if ('url' in item) attachments.push({ mediaType: item.kind, url: item.url })
  }
  return { attachments, kinds: gathered }
}

/** What the send did to the links: on the push, trimmed out of it, or never sent. */
export type TestMediaSendFate = 'attached' | 'trimmed' | 'not-sent'

/** The per-kind report of one test push, every refusal logged. */
export function reportTestMedia(
  ports: TestPushMediaPorts,
  input: TestPushMediaAsk,
  gathered: GatheredTestMedia,
  fate: TestMediaSendFate,
): PersonalDeviceTestPushMedia[] {
  return gathered.kinds.map((item): PersonalDeviceTestPushMedia => {
    const reason = 'url' in item ? fate : item.reason
    if (reason === 'attached') return { kind: item.kind, status: 'attached' }
    ports.logger.warn(`test push media refused: ${item.kind} is not on the push (${reason})`, {
      tags: { deviceId: input.deviceId },
      meta: { cameraDeviceId: input.cameraDeviceId, kind: item.kind, reason },
    })
    return { kind: item.kind, status: 'refused', reason }
  })
}
