/** Saves the draft of one dashboard: one update at a time, and a lost answer found again. */
import type { DashboardDraft } from '../model/draft'
import { sameContent } from '../model/same-content'
import type {
  Dashboard,
  DashboardConflict,
  DashboardRefused,
  DashboardSaved,
  DashboardsPort,
  DashboardUpdate,
  DashboardUpdateAnswer,
} from './port'

export type SaveFailure =
  /** Deleted, or no longer shared with the caller. */
  { readonly code: 'not-found' } | { readonly code: 'error'; readonly message: string }

export interface SaveFailed {
  readonly status: 'failed'
  readonly cause: SaveFailure
}

/** The draft is the caller's, and no outcome touches it. `saved`: the hub holds the draft asked for. */
export type SaveDraftOutcome = DashboardSaved | DashboardConflict | DashboardRefused | SaveFailed

export interface DraftSaverOptions {
  readonly port: DashboardsPort
  readonly callerId: string
  /** The hub said what it holds now; runs before the save answers. */
  readonly onCurrent: (dashboard: Dashboard) => Promise<void>
}

export class DraftSaver {
  private running: Promise<SaveDraftOutcome> | null = null
  /** The newest draft asked to be saved during `running`, and the save every such call waits for. */
  private waiting: DashboardDraft | null = null
  private next: Promise<SaveDraftOutcome> | null = null
  /** What was sent and never answered: the hub may hold it. */
  private unanswered: readonly DashboardUpdate[] = []

  constructor(private readonly options: DraftSaverOptions) {}

  /** Nothing runs, and nothing is left to recognise: a new saver would do the same. */
  get idle(): boolean {
    return this.running === null && this.unanswered.length === 0
  }

  /** Never rejects. */
  save(draft: DashboardDraft): Promise<SaveDraftOutcome> {
    if (this.running) {
      this.waiting = draft
      this.next ??= this.running.then((outcome) => this.follow(outcome))
      return this.next
    }
    this.running = this.send(draft).then((outcome) => {
      // With a save waiting, `follow` takes over: until then nothing else may start.
      if (!this.next) this.running = null
      return outcome
    })
    return this.running
  }

  /** The waiting save, over what the one before it wrote; if that wrote nothing, its answer. */
  private follow(outcome: SaveDraftOutcome): Promise<SaveDraftOutcome> | SaveDraftOutcome {
    const draft = this.waiting
    this.running = null
    this.waiting = null
    this.next = null
    if (!draft || outcome.status !== 'saved') return outcome
    return this.save({ ...draft, revision: outcome.dashboard.revision })
  }

  private async send(draft: DashboardDraft): Promise<SaveDraftOutcome> {
    const update = { id: draft.id, baseRevision: draft.revision, content: draft.content }
    let answer: DashboardUpdateAnswer
    try {
      answer = await this.options.port.update(update)
    } catch (error) {
      this.unanswered = [...this.unanswered, update]
      const message = error instanceof Error ? error.message : String(error)
      return { status: 'failed', cause: { code: 'error', message } }
    }
    if (answer.status === 'refused') return answer
    if (answer.status === 'not-found') {
      this.unanswered = []
      return { status: 'failed', cause: { code: 'not-found' } }
    }

    const now = answer.status === 'conflict' ? answer.current : answer.dashboard
    await this.options.onCurrent(now)
    const own = answer.status === 'conflict' && this.isUnanswered(now)
    if (own && !sameContent(now.content, draft.content)) {
      // `unanswered` stays: until this one is answered, the hub may still hold the earlier save.
      return this.send({ ...draft, revision: now.revision })
    }
    this.unanswered = []
    return own ? { status: 'saved', dashboard: now } : answer
  }

  /** Whether the hub holds one of the caller's own saves whose answer was lost. */
  private isUnanswered(now: Dashboard): boolean {
    return (
      now.updatedBy === this.options.callerId &&
      this.unanswered.some(({ content }) => sameContent(content, now.content))
    )
  }
}
