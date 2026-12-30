/**
 * What a row keeps of a send, and of the round before it (D1334).
 *
 * The phones that do not wait for the footage are told in a first round, the others in a second. The
 * row records the first as soon as it is over, so what those phones got never depends on what happens
 * to the others: a snooze, a deleted rule or a target that fails in between.
 */
import type { NcHistoryAttachment } from '@dominevo/types'
import type {
  NcLateFiles,
  NcOutboxEntry,
  NcOutboxPayload,
  NcSentRecord,
  NcToldRound,
} from './outbox.js'

interface NcRowFiles {
  readonly artifactIds: readonly string[]
  readonly attachments: readonly NcHistoryAttachment[]
}

/** Whether any member of the row's group was told already. */
export function hasTold({ toldMembers }: NcOutboxPayload): boolean {
  return (toldMembers?.length ?? 0) > 0
}

/** For the log line of a row that ends early: whom it was sent to. */
export function toldMeta({ payload }: NcOutboxEntry): { readonly told?: readonly string[] } {
  return hasTold(payload) && payload.toldMembers !== undefined ? { told: payload.toldMembers } : {}
}

/** A row that will not be sent (again): `sent` for those who were told, else `dead`. */
export function endedEarly(entry: NcOutboxEntry, at: number, reason: string): NcOutboxEntry {
  return {
    ...entry,
    status: hasTold(entry.payload) ? 'sent' : 'dead',
    updatedAt: at,
    lastError: reason,
  }
}

/**
 * The files of both rounds. Each round stores its own copy of the still, so a kind the first one
 * stored is not listed twice; what only the second carried is added.
 */
function joinFiles(first: NcRowFiles, second: NcRowFiles): NcRowFiles {
  const stored = new Set(
    first.attachments.filter((a) => a.artifactId !== undefined).map((a) => a.kind),
  )
  const added = second.attachments.filter((a) => !stored.has(a.kind))
  const replaced = new Set(added.map((a) => a.kind))
  const copies = new Set(
    second.attachments.filter((a) => stored.has(a.kind)).map((a) => a.artifactId),
  )
  const ids = second.artifactIds.filter((id) => !copies.has(id) && !first.artifactIds.includes(id))
  return {
    artifactIds: [...first.artifactIds, ...ids],
    attachments: [...first.attachments.filter((a) => !replaced.has(a.kind)), ...added],
  }
}

function filesOf(record: NcSentRecord | NcOutboxPayload): NcRowFiles {
  return { artifactIds: record.artifactIds ?? [], attachments: record.attachments ?? [] }
}

/**
 * The promised id that `sent` leaves dead: it carries a GIF of its own under another id (after a
 * restart the footage is made again), or under none (the store did not take it).
 */
function brokenPromise(before: NcOutboxPayload, sent: NcSentRecord): string | undefined {
  const promised = before.promisedArtifactId
  if (promised === undefined || sent.artifactIds?.includes(promised) === true) return undefined
  return sent.attachments?.some((a) => a.kind === 'gif') === true ? promised : undefined
}

function without(files: NcRowFiles, id: string): NcRowFiles {
  return {
    artifactIds: files.artifactIds.filter((other) => other !== id),
    attachments: files.attachments.filter((a) => a.artifactId !== id),
  }
}

/** What a send writes on its row; an absent field never overwrites what an earlier send left. */
export function recordedSend(
  before: NcOutboxPayload,
  sent: NcSentRecord,
): Partial<NcOutboxPayload> {
  const dead = brokenPromise(before, sent)
  const kept = dead === undefined ? filesOf(before) : without(filesOf(before), dead)
  const { artifactIds, attachments } =
    before.toldMembers === undefined ? filesOf(sent) : joinFiles(kept, filesOf(sent))
  return {
    ...(sent.promisedArtifactId !== undefined
      ? { promisedArtifactId: sent.promisedArtifactId }
      : {}),
    ...(dead !== undefined ? { withdrawnArtifactId: dead } : {}),
    ...(sent.confirm !== undefined ? { confirmVerdict: sent.confirm } : {}),
    ...(artifactIds.length > 0 ? { artifactIds } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(sent.renderedTitle !== undefined ? { renderedTitle: sent.renderedTitle } : {}),
    ...(sent.renderedBody !== undefined ? { renderedBody: sent.renderedBody } : {}),
    ...(sent.liveOmitted !== undefined ? { liveOmitted: sent.liveOmitted } : {}),
  }
}

/** The row after a round that is not the last. */
export function toldPayload(
  before: NcOutboxPayload,
  told: NcToldRound | undefined,
): NcOutboxPayload {
  if (told === undefined || told.members.length === 0) return before
  const members = new Set([...(before.toldMembers ?? []), ...told.members])
  return { ...before, ...recordedSend(before, told.record), toldMembers: [...members] }
}

/**
 * The row once nothing is left to send. A last round that was really sent (it has its words) speaks
 * for the whole group; one that was silenced leaves the row to those who were told.
 */
export function settledPayload(before: NcOutboxPayload, last: NcSentRecord): NcOutboxPayload {
  if (last.renderedTitle === undefined && last.renderedBody === undefined) return before
  const { toldMembers: _told, ...whole } = before
  return whole
}

/** The row with the files that were still being made, or null when it names them already. */
export function withLateFiles(before: NcOutboxPayload, late: NcLateFiles): NcOutboxPayload | null {
  const { artifactIds, attachments } = filesOf(before)
  const { notMade } = late
  const withdrawn = notMade !== undefined && artifactIds.includes(notMade)
  const ids = late.artifactIds.filter((id) => !artifactIds.includes(id))
  if (ids.length === 0 && !withdrawn) return null
  const added = late.attachments.filter(
    (a) => a.artifactId === undefined || ids.includes(a.artifactId),
  )
  return {
    ...before,
    artifactIds: [...artifactIds.filter((id) => !withdrawn || id !== notMade), ...ids],
    attachments: [...attachments.filter((a) => !withdrawn || a.artifactId !== notMade), ...added],
    ...(withdrawn ? { withdrawnArtifactId: notMade } : {}),
  }
}

/**
 * The files made late for rows that are still waiting. Each joins its row when the row ends: a later
 * attempt writes the row from what it read before the files were ready.
 */
export class NcHeldLateFiles {
  private readonly files = new Map<string, NcLateFiles>()

  hold(entryId: string, late: NcLateFiles): void {
    this.files.set(entryId, late)
  }

  forget(entryId: string): void {
    this.files.delete(entryId)
  }

  /** A row ending `sent`, with the files held for it; the same object when nothing changes. */
  into(ended: NcOutboxEntry): NcOutboxEntry {
    const late = this.files.get(ended.id)
    if (late === undefined || ended.status !== 'sent') return ended
    const payload = withLateFiles(ended.payload, late)
    return payload === null ? ended : { ...ended, payload }
  }
}
