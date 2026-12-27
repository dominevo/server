/** Which titles a person was reminded of, and when: the same one is not told again for a month. */
import type { RecordKindHandle } from '@dominevo/types'
import type { ReminderLedgerBody } from './record-kinds.js'

export const REMIND_AGAIN_MS: number = 30 * 86_400_000

export class RemindedTitles {
  constructor(
    private readonly rows: RecordKindHandle<ReminderLedgerBody>,
    private readonly now: () => number,
  ) {}

  /** The titles told to that person in the last month, but for the message of `windowEndMs` itself. */
  async before(userId: string, windowEndMs: number): Promise<ReadonlySet<string>> {
    const told = (await this.rows.get(userId))?.data.told ?? []
    return new Set(
      told
        .filter(
          (t) => t.windowEndMs !== windowEndMs && windowEndMs - t.windowEndMs < REMIND_AGAIN_MS,
        )
        .map(({ key }) => key),
    )
  }

  /** Once a phone took the message, and not before: what never left may be told next week. */
  async note(userId: string, windowEndMs: number, keys: readonly string[]): Promise<void> {
    const told = (await this.rows.get(userId))?.data.told ?? []
    const added = keys.filter(
      (key) => !told.some((t) => t.key === key && t.windowEndMs === windowEndMs),
    )
    if (added.length === 0) return
    const recent = told.filter((t) => windowEndMs - t.windowEndMs < REMIND_AGAIN_MS)
    await this.rows.put({
      id: userId,
      at: this.now(),
      data: { told: [...recent, ...added.map((key) => ({ key, windowEndMs }))] },
    })
  }

  async forget(userId: string): Promise<void> {
    await this.rows.delete(userId)
  }
}
