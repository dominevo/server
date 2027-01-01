/**
 * Saves the drafts of one dashboard: one update at a time, and a lost answer found again.
 *
 * Several editors of one app may ask. A draft goes over an earlier save only when that save came from
 * the same editor, which has seen what it wrote; to any other editor the hub answers `conflict`.
 */
import type { DashboardContent } from '@dominevo/types/client'
import type { DashboardDraft } from '../model/draft'
import { sameContent } from '../model/same-content'
import { type CallFailure, callFailureOf } from './call-failure'
import type {
  Dashboard,
  DashboardConflict,
  DashboardRefused,
  DashboardSaved,
  DashboardSavePort,
  DashboardUpdateAnswer,
} from './port'

export type SaveFailure =
  /** Deleted, or no longer shared with the caller. */
  | { readonly code: 'not-found' }
  /** Nobody answered: the hub may hold the draft. */
  | { readonly code: 'error'; readonly message: string }
  | Exclude<CallFailure, { code: 'no-answer' }>

export interface SaveFailed {
  readonly status: 'failed'
  readonly cause: SaveFailure
}

/** The draft is the caller's, and no outcome touches it. `saved`: the hub holds the draft asked for. */
export type SaveDraftOutcome = DashboardSaved | DashboardConflict | DashboardRefused | SaveFailed

/** One open editor; another visit is another editor. */
export type EditorKey = symbol

export interface DraftSaverOptions {
  readonly port: DashboardSavePort
  readonly callerId: string
  /** The hub said what it holds now; runs before the save answers. */
  readonly onCurrent: (dashboard: Dashboard) => Promise<void>
}

type Answer = (outcome: SaveDraftOutcome) => void

/** What an editor asked while another save ran: its newest draft, for everyone waiting on it. */
interface WaitingSave {
  readonly editor: EditorKey
  readonly draft: DashboardDraft
  readonly outcome: Promise<SaveDraftOutcome>
  readonly answer: Answer
}

/** What was sent and never answered: the hub may hold it. */
interface UnansweredSave {
  readonly editor: EditorKey
  readonly content: DashboardContent
}

function waitingSave(editor: EditorKey, draft: DashboardDraft): WaitingSave {
  let answer: Answer = () => undefined
  const outcome = new Promise<SaveDraftOutcome>((resolve) => {
    answer = resolve
  })
  return { editor, draft, outcome, answer }
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : `${error}`)
const failed = (cause: SaveFailure): SaveFailed => ({ status: 'failed', cause })

export class DraftSaver {
  private running = false
  /** At most one for each editor, in the order they asked. */
  private waiting: readonly WaitingSave[] = []
  private unanswered: readonly UnansweredSave[] = []

  constructor(private readonly options: DraftSaverOptions) {}

  /** Nothing runs, and nothing is left to recognise: a new saver would do the same. */
  get idle(): boolean {
    return !this.running && this.lostSaves === 0
  }

  /** How many different saves were sent and never answered. */
  get lostSaves(): number {
    return this.unanswered.length
  }

  /** Never rejects. */
  save(editor: EditorKey, draft: DashboardDraft): Promise<SaveDraftOutcome> {
    const asked = this.waiting.find((save) => save.editor === editor)
    if (asked) {
      this.waiting = this.waiting.map((save) => (save === asked ? { ...save, draft } : save))
      return asked.outcome
    }
    const added = waitingSave(editor, draft)
    this.waiting = [...this.waiting, added]
    if (!this.running) void this.run()
    return added.outcome
  }

  private async run(): Promise<void> {
    this.running = true
    for (let save = this.waiting[0]; save; save = this.waiting[0]) {
      this.waiting = this.waiting.slice(1)
      const outcome = await this.send(save.editor, save.draft)
      save.answer(outcome)
      this.follow(save.editor, outcome)
    }
    this.running = false
  }

  /** What the same editor asked meanwhile goes over what it wrote; if it wrote nothing, same answer. */
  private follow(editor: EditorKey, outcome: SaveDraftOutcome): void {
    const next = this.waiting.find((save) => save.editor === editor)
    if (!next) return
    if (outcome.status !== 'saved') {
      this.waiting = this.waiting.filter((save) => save !== next)
      next.answer(outcome)
      return
    }
    const draft = { ...next.draft, revision: outcome.dashboard.revision }
    this.waiting = this.waiting.map((save) => (save === next ? { ...save, draft } : save))
  }

  private async send(editor: EditorKey, draft: DashboardDraft): Promise<SaveDraftOutcome> {
    const { id, revision: baseRevision, content } = draft
    let answer: DashboardUpdateAnswer
    try {
      answer = await this.options.port.update({ id, baseRevision, content })
    } catch (error) {
      const failure = callFailureOf(error)
      switch (failure.code) {
        case 'not-ready':
        case 'not-sent':
        case 'no-access':
          return failed(failure)
        case 'hub-error':
          // It can come after the write.
          this.leaveUnanswered({ editor, content })
          return failed(failure)
        case 'no-answer':
          this.leaveUnanswered({ editor, content })
          return failed({ code: 'error', message: errorText(error) })
      }
    }
    if (answer.status === 'refused') return answer
    if (answer.status === 'not-found') {
      this.unanswered = []
      return failed({ code: 'not-found' })
    }
    if (answer.status === 'conflict') return this.resolve(editor, draft, answer)
    await this.options.onCurrent(answer.dashboard)
    this.unanswered = []
    return answer
  }

  /** A conflict with a save of this app whose answer was lost is not one for whoever sent it. */
  private async resolve(
    editor: EditorKey,
    draft: DashboardDraft,
    conflict: DashboardConflict,
  ): Promise<SaveDraftOutcome> {
    const { current } = conflict
    await this.options.onCurrent(current)
    const lost = this.lostSavesHolding(current)
    if (lost.length === 0) {
      this.unanswered = []
      return conflict
    }
    if (sameContent(current.content, draft.content)) {
      this.unanswered = []
      return { status: 'saved', dashboard: current }
    }
    // `unanswered` stays: until a save is answered, the hub may still hold the earlier one.
    if (!lost.some((save) => save.editor === editor)) return conflict
    return this.send(editor, { ...draft, revision: current.revision })
  }

  private leaveUnanswered(sent: UnansweredSave): void {
    const known = this.unanswered.some(
      ({ editor, content }) => editor === sent.editor && sameContent(content, sent.content),
    )
    if (!known) this.unanswered = [...this.unanswered, sent]
  }

  /** The lost saves the hub turns out to hold. */
  private lostSavesHolding(current: Dashboard): readonly UnansweredSave[] {
    if (current.updatedBy !== this.options.callerId) return []
    return this.unanswered.filter(({ content }) => sameContent(content, current.content))
  }
}
