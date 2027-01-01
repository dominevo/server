/** The savers in use, of the whole app: a save outlives the editor that asked for it. */
import type { QueryClient } from '@tanstack/react-query'
import type { DashboardDraft } from '../model/draft'
import { DraftSaver, type EditorKey, type SaveDraftOutcome } from './draft-saver'
import type { Dashboard, DashboardSavePort } from './port'

export interface SaveRequest {
  readonly callerId: string
  readonly editor: EditorKey
  readonly draft: DashboardDraft
  readonly onCurrent: (dashboard: Dashboard) => Promise<void>
}

export class SaverPool {
  private readonly savers = new Map<string, DraftSaver>()

  constructor(private readonly port: DashboardSavePort) {}

  /** How many dashboards have a save running, or one whose answer was lost. */
  get size(): number {
    return this.savers.size
  }

  async save({ callerId, editor, draft, onCurrent }: SaveRequest): Promise<SaveDraftOutcome> {
    const key = JSON.stringify([callerId, draft.id])
    const saver = this.savers.get(key) ?? new DraftSaver({ port: this.port, callerId, onCurrent })
    this.savers.set(key, saver)
    const outcome = await saver.save(editor, draft)
    if (saver.idle && this.savers.get(key) === saver) this.savers.delete(key)
    return outcome
  }
}

const pools = new WeakMap<QueryClient, WeakMap<DashboardSavePort, SaverPool>>()

/** One pool for each app (its query client) and port. */
export function saverPoolOf(queries: QueryClient, port: DashboardSavePort): SaverPool {
  const byPort = pools.get(queries) ?? new WeakMap<DashboardSavePort, SaverPool>()
  pools.set(queries, byPort)
  const pool = byPort.get(port) ?? new SaverPool(port)
  byPort.set(port, pool)
  return pool
}
