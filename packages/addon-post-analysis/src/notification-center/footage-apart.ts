/**
 * The GIF, clip and sound of a row, made apart from the messages that do not wait for them (D1334).
 *
 * A doorbell is told at once and its GIF needs footage from after the press. A phone says through
 * its target what it does meanwhile (`TargetLateMedia`): it is sent the message without the file, or
 * with the id the file will have. Every other destination still gets one message with the file in it.
 * The file is made once per row, whoever waits for it.
 */
import type { TargetLateMedia } from '@dominevo/types'
import type { NcNotificationAttachment, NcResolvedAttachment } from './dispatcher.js'
import { memberListOf, type NcMemberLists } from './member-attachments.js'
import type { NcLateFiles, NcOutboxConfirmVerdict } from './outbox.js'

/** An id the hub store holds for a body still to come, and the owner record it is held under. */
export interface NcArtifactReservation {
  readonly artifactId: string
  readonly ownerRecordId: string
}

/** The footage once filed: what a message that waited carries, and what the row records. */
export interface NcFootageFiles extends NcLateFiles {
  readonly media: readonly NcNotificationAttachment[]
}

export const NO_FOOTAGE_FILES: NcFootageFiles = { media: [], artifactIds: [], attachments: [] }

/** Long enough for every retry a row makes soon after its first send; the bytes are held meanwhile. */
export const NC_FOOTAGE_JOB_TTL_MS = 10 * 60_000

/** What the model said of the row, asked once however many times its message is built. */
export interface NcFootageJudged<Narration> {
  readonly verdict: NcOutboxConfirmVerdict | null
  readonly narration: Narration | null
}

export interface NcFootageJobInput {
  readonly startedAt: number
  /** The id a phone is told of before the file exists; null = no phone of the row asks for one. */
  readonly promised: NcArtifactReservation | null
  /** Never rejects: footage that cannot be made is an empty list. */
  readonly rendered: Promise<readonly NcResolvedAttachment[]>
  readonly giveUp: (promised: NcArtifactReservation) => void
}

export class NcFootageJob<Narration> {
  private files: Promise<NcFootageFiles> | null = null
  private said: NcFootageJudged<Narration> | null = null

  constructor(private readonly input: NcFootageJobInput) {}

  get startedAt(): number {
    return this.input.startedAt
  }

  get promised(): NcArtifactReservation | null {
    return this.input.promised
  }

  get judged(): NcFootageJudged<Narration> | null {
    return this.said
  }

  noteJudged(judged: NcFootageJudged<Narration>): void {
    this.said = judged
  }

  /** File the footage, once: a later caller gets the first one's files. `file` never rejects. */
  publish(
    file: (rendered: readonly NcResolvedAttachment[]) => Promise<NcFootageFiles>,
  ): Promise<NcFootageFiles> {
    this.files ??= this.input.rendered.then(file).then((files) => {
      const { promised } = this.input
      if (promised !== null && !files.artifactIds.includes(promised.artifactId)) {
        this.input.giveUp(promised)
      }
      return files
    })
    return this.files
  }

  /** No message of the row left: nobody will ask for the file. */
  drop(): void {
    if (this.files !== null) return
    this.files = Promise.resolve(NO_FOOTAGE_FILES)
    if (this.input.promised !== null) this.input.giveUp(this.input.promised)
  }
}

/** The footage of the rows being sent, by row id. */
export class NcFootageJobs<Narration> {
  private readonly jobs = new Map<string, NcFootageJob<Narration>>()

  get(entryId: string): NcFootageJob<Narration> | undefined {
    return this.jobs.get(entryId)
  }

  start(entryId: string, input: NcFootageJobInput): NcFootageJob<Narration> {
    const job = new NcFootageJob<Narration>(input)
    this.jobs.set(entryId, job)
    return job
  }

  /** The row is done with it; a file still being made is finished by whoever holds the promise. */
  forget(entryId: string): void {
    this.jobs.delete(entryId)
  }

  evictAged(now: number): void {
    for (const [id, job] of this.jobs) {
      if (now - job.startedAt < NC_FOOTAGE_JOB_TTL_MS) continue
      job.drop()
      this.jobs.delete(id)
    }
  }
}

/** Who one send of the row goes to, and with what. */
export interface NcFootageSplit {
  /** This send carries the finished files, so it leaves after them. */
  readonly waits: boolean
  /** The recipients of this send that do not wait. */
  readonly early: readonly string[]
  /** The recipients left for the next send, which waits. Empty = this send is for everyone. */
  readonly later: readonly string[]
}

/**
 * A row is split once at most: the send after it, and every retry, goes to all it still owes. So a
 * phone that could not be reached the first time never makes a second round of it.
 */
export function splitByFootage(input: {
  readonly recipients: readonly string[]
  readonly phones: ReadonlyMap<string, TargetLateMedia>
  readonly promised: boolean
  readonly isRetry: boolean
}): NcFootageSplit {
  const early = input.recipients.filter((id) => {
    const lateMedia = input.phones.get(id)
    return lateMedia === 'left-out' || (lateMedia === 'pending' && input.promised)
  })
  const waiting = input.recipients.filter((id) => !early.includes(id))
  if (waiting.length === 0) return { waits: false, early, later: [] }
  if (early.length === 0 || input.isRetry) return { waits: true, early, later: [] }
  return { waits: false, early, later: waiting }
}

/** Footage follows the picture that leads the notification, and stands before every other one. */
export function withFootage(
  list: readonly NcNotificationAttachment[],
  footage: readonly NcNotificationAttachment[],
): readonly NcNotificationAttachment[] {
  const lead = list[0]?.mediaType === 'image' ? 1 : 0
  return [...list.slice(0, lead), ...footage, ...list.slice(lead)]
}

/** The entry of a GIF still being made. */
export function pendingGif(promised: NcArtifactReservation): NcNotificationAttachment {
  return {
    mediaType: 'gif',
    artifactId: promised.artifactId,
    mime: 'image/gif',
    name: 'event.gif',
    pending: true,
  }
}

/**
 * The lists of the members that do not get what the group gets: with the entry of the GIF where the
 * group's list has none yet, and without the files where the group's list has them.
 */
export function footageMemberLists(input: {
  readonly split: NcFootageSplit
  readonly phones: ReadonlyMap<string, TargetLateMedia>
  readonly promised: NcArtifactReservation | null
  readonly files: NcFootageFiles
  readonly lists: NcMemberLists
  readonly group: readonly NcNotificationAttachment[]
}): NcMemberLists {
  const { split, phones, promised, files, lists, group } = input
  const own = split.early.flatMap((id) => {
    const { media, references } = memberListOf(lists[id], group)
    if (phones.get(id) === 'pending') {
      if (split.waits || promised === null) return []
      return [[id, [...withFootage(media, [pendingGif(promised)]), ...references]] as const]
    }
    if (!split.waits) return []
    return [[id, [...media.filter((a) => !files.media.includes(a)), ...references]] as const]
  })
  return { ...lists, ...Object.fromEntries(own) }
}
