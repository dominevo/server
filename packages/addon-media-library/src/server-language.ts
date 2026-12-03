import type { ContentLanguage, IScopedLogger } from '@dominevo/types'
import { DEFAULT_LOCALE, errMsg } from '@dominevo/types'

/** A refresh is started at most this often, by a read that finds the answer older. */
export const SERVER_LANGUAGE_REFRESH_MS = 60_000

/** What the addon asks the system for: the server-wide default language (`system.info`). */
/** `null` when the system could not read it: unknown, to be treated like a failed call. */
export type ReadServerLanguage = () => Promise<ContentLanguage | null>

/**
 * The server's default language, kept in memory so no catalogue read waits on the system call.
 * A read answers what is held; one that finds it older than {@link SERVER_LANGUAGE_REFRESH_MS}
 * starts a refresh and does not wait for it. A refresh that fails changes nothing (the last answer
 * stays, English when there never was one) and says so in the log.
 */
export class ServerLanguage {
  private value: ContentLanguage = DEFAULT_LOCALE
  private attemptedAt: number | null = null
  private inFlight: Promise<void> | null = null

  constructor(
    private readonly read: ReadServerLanguage,
    private readonly now: () => number,
    private readonly logger: IScopedLogger,
  ) {}

  /** Ask now and wait; used at boot and at the start of a scan, never on a read. */
  refresh(): Promise<void> {
    if (this.inFlight !== null) return this.inFlight
    const run = (async (): Promise<void> => {
      try {
        const read = await this.read()
        if (read === null) {
          this.logger.warn('server default language unreadable: keeping the last one', {
            meta: { kept: this.value },
          })
        } else {
          this.value = read
        }
      } catch (error) {
        this.logger.warn('server default language not read: keeping the last one', {
          meta: { error: errMsg(error), kept: this.value },
        })
      } finally {
        // A failure counts as an attempt too: a down system is not asked again on every read.
        this.attemptedAt = this.now()
        this.inFlight = null
      }
    })()
    this.inFlight = run
    return run
  }

  /** The held language; starts a background refresh when it is stale. Never throws, never waits. */
  current(): ContentLanguage {
    if (this.attemptedAt === null || this.now() - this.attemptedAt >= SERVER_LANGUAGE_REFRESH_MS) {
      void this.refresh()
    }
    return this.value
  }
}
