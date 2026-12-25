/**
 * The files that appeared and were not looked at yet, written down before anything is asked about
 * them: a read that fails, or a stop of the hub, only delays them. The scan names them before it
 * stores their items (`expect`), because after that no later scan calls them new.
 */
import type { IScopedLogger, RecordKindHandle } from '@dominevo/types'
import type { AppearedFile } from '../scanner.js'
import { type ArrivalBody, ArrivalBodySchema } from './record-kinds.js'

const READ_PAGE = 200
/** How long a scan may take to store and measure what it named, before it is looked at anyway. */
export const ARRIVAL_HOLD_MS: number = 30 * 60_000

export interface Arrival extends ArrivalBody {
  /** The item id. */
  readonly id: string
  readonly appearedAt: number
}

export class ReadyArrivals {
  /** Files the store did not take: kept here and written at the next pass. */
  private readonly unstored = new Map<string, Arrival>()
  /** Item id → until when a scan still works on it. In memory: a scan does not survive a restart. */
  private readonly held = new Map<string, number>()

  constructor(
    private readonly kind: RecordKindHandle<ArrivalBody>,
    private readonly now: () => number,
    private readonly logger: IScopedLogger,
  ) {}

  /** The scan is about to store these. Never throws into it. */
  async expect(files: readonly AppearedFile[]): Promise<void> {
    for (const { id } of files) this.held.set(id, this.now() + ARRIVAL_HOLD_MS)
    await this.write(files)
  }

  /** The scan is done with these. Never throws into it. */
  async add(files: readonly AppearedFile[]): Promise<void> {
    await this.write(files)
    for (const { id } of files) this.held.delete(id)
  }

  /** What is to be looked at now, the oldest first. */
  async due(): Promise<readonly Arrival[]> {
    const now = this.now()
    for (const arrival of [...this.unstored.values()]) await this.put(arrival)
    for (const [id, until] of [...this.held]) if (until <= now) this.held.delete(id)
    const out: Arrival[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        limit: READ_PAGE,
        where: { dueAt: { lte: now } },
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const { id, at, data } of page.records) {
        const parsed = ArrivalBodySchema.safeParse(data)
        if (parsed.success) out.push({ id, appearedAt: at ?? 0, ...parsed.data })
        else {
          this.logger.warn('ready notification lost: its stored file cannot be read', {
            tags: { itemId: id },
          })
          await this.kind.delete(id)
        }
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
      .filter(({ id }) => !this.held.has(id))
      .toSorted((a, b) => a.appearedAt - b.appearedAt)
  }

  async retryAt(id: string, dueAt: number): Promise<void> {
    await this.kind.patch(id, { dueAt })
  }

  async done(id: string): Promise<void> {
    await this.kind.delete(id)
  }

  private async write(files: readonly AppearedFile[]): Promise<void> {
    const at = this.now()
    for (const { id, ...file } of files) await this.put({ id, appearedAt: at, dueAt: at, file })
  }

  private async put(arrival: Arrival): Promise<void> {
    const { id, appearedAt, ...data } = arrival
    try {
      await this.kind.put({ id, at: appearedAt, data })
      this.unstored.delete(id)
    } catch (error: unknown) {
      if (!this.unstored.has(id)) {
        this.logger.warn('ready notification: the new file is not stored yet; tried again', {
          tags: { itemId: id },
          meta: { error: String(error) },
        })
      }
      this.unstored.set(id, arrival)
    }
  }
}
