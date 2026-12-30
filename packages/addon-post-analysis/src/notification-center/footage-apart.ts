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
import { withinMs } from './within-ms.js'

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
  readonly now: () => number
  /** The id the GIF is told by before it exists. Never rejects; null = nobody asked, or none was given. */
  readonly reserving: Promise<NcArtifactReservation | null>
  /** Past it nobody is told the id of a file that is not there: the hub store is about to end it. */
  readonly tellUntil: number
  /** Never rejects: footage that cannot be made is an empty list. */
  readonly rendered: Promise<readonly NcResolvedAttachment[]>
  readonly giveUp: (promised: NcArtifactReservation) => void
}

export class NcFootageJob<Narration> {
  private files: Promise<NcFootageFiles> | null = null
  private said: NcFootageJudged<Narration> | null = null
  private held: NcArtifactReservation | null = null
  /** `over`: the footage was filed or dropped, and no file will come under an id. */
  private standing: 'open' | 'filled' | 'over' = 'open'
  private readonly answered: Promise<void>

  constructor(private readonly input: NcFootageJobInput) {
    this.answered = input.reserving.then((reserved) => {
      if (reserved === null) return
      if (this.standing === 'open') this.held = reserved
      else this.input.giveUp(reserved)
    })
  }

  get startedAt(): number {
    return this.input.startedAt
  }

  /** The id a phone may be told, now: one that has its file, or that will still be given one. */
  get promised(): NcArtifactReservation | null {
    if (this.standing === 'filled') return this.held
    if (this.standing === 'over' || this.input.now() >= this.input.tellUntil) return null
    return this.held
  }

  get judged(): NcFootageJudged<Narration> | null {
    return this.said
  }

  noteJudged(judged: NcFootageJudged<Narration>): void {
    this.said = judged
  }

  /** The id once it was given, or null when it was not given within `ms` of the start of the job. */
  async reserved(ms: number): Promise<NcArtifactReservation | null> {
    const left = Math.max(0, this.input.startedAt + ms - this.input.now())
    await withinMs(this.answered, left, 'file id reservation').catch(() => undefined)
    return this.promised
  }

  /** File the footage, once: a later caller gets the first one's files. `file` never rejects. */
  publish(
    file: (
      rendered: readonly NcResolvedAttachment[],
      reserved: NcArtifactReservation | null,
    ) => Promise<NcFootageFiles>,
  ): Promise<NcFootageFiles> {
    this.files ??= this.input.rendered.then(async (rendered) => {
      const reserved = this.held
      if (reserved === null) this.standing = 'over'
      const files = await file(rendered, reserved)
      if (reserved === null) return files
      if (files.artifactIds.includes(reserved.artifactId)) {
        this.standing = 'filled'
        return files
      }
      this.standing = 'over'
      this.input.giveUp(reserved)
      return { ...files, notMade: reserved.artifactId }
    })
    return this.files
  }

  /** No message of the row left: nobody will ask for the file. */
  drop(): void {
    if (this.files !== null) return
    this.files = Promise.resolve(NO_FOOTAGE_FILES)
    this.standing = 'over'
    if (this.held !== null) this.input.giveUp(this.held)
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
 * phone that could not be reached the first time never makes a second round of it. `gifAlone`: an app
 * that asks again can be told of a GIF only, so it waits for a rule that wants more.
 */
export function splitByFootage(input: {
  readonly recipients: readonly string[]
  readonly phones: ReadonlyMap<string, TargetLateMedia>
  readonly gifAlone: boolean
  readonly isRetry: boolean
}): NcFootageSplit {
  const early = input.recipients.filter((id) => {
    const lateMedia = input.phones.get(id)
    return lateMedia === 'left-out' || (lateMedia === 'pending' && input.gifAlone)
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
