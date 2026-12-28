/**
 * What the administrator decided about the assistant people use: one row of `assist-policy`,
 * with the online destination each online profile was allowed for (`cloud-consent.ts`).
 *
 * An absent row is the defaults (every list empty, nothing online allowed). A row that does not
 * parse and a read that fails both THROW: the callers answer `unknown` / `error`, never "not
 * configured" and never the defaults, which would serve people under bounds nobody set.
 */
import {
  AI_ASSIST_POLICY_DEFAULTS,
  type IScopedLogger,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { aiRecordKinds } from '../record-kinds.js'
import { type StoredAssistPolicy, StoredAssistPolicySchema } from './cloud-consent.js'

const POLICY_ROW_ID = 'policy'

export interface AssistPolicyReader {
  read(): Promise<StoredAssistPolicy>
}

/** What a change makes of the row as it stands at its turn; `null` = leave it as it is. */
export type AssistPolicyChange = (current: StoredAssistPolicy) => Promise<StoredAssistPolicy | null>

export interface AssistPolicyAccess extends AssistPolicyReader {
  /**
   * The only way the row is written: one change at a time, each reading the row when its turn
   * comes, so no writer stores over a row it has not seen. Answers what it wrote, or `null`.
   */
  update(change: AssistPolicyChange): Promise<StoredAssistPolicy | null>
}

/** How long one change may take: it reads a profile and nothing else. */
const CHANGE_TIMEOUT_MS = 30_000

/** The stored entries that are something and yet no permission: accepted, and worth nothing. */
function unreadableConsents(data: unknown, read: StoredAssistPolicy): boolean {
  if (typeof data !== 'object' || data === null || !('onlineConsents' in data)) return false
  const { onlineConsents } = data
  if (typeof onlineConsents !== 'object' || onlineConsents === null) return true
  return Object.entries(onlineConsents).some(
    ([id, value]) => value !== null && (read.onlineConsents[id] ?? null) === null,
  )
}

export class AssistPolicyStore implements AssistPolicyAccess {
  /** The change running now and those before it, settled. */
  private turn: Promise<void> = Promise.resolve()
  /** Said once per row that holds it, not on every read. */
  private unreadableConsentLogged = false

  constructor(
    private readonly kind: RecordKindHandle<StoredAssistPolicy>,
    private readonly logger: IScopedLogger,
    private readonly changeTimeoutMs: number = CHANGE_TIMEOUT_MS,
  ) {}

  static of(
    records: Pick<RecordsAccess, 'kind'>,
    logger: IScopedLogger,
    changeTimeoutMs?: number,
  ): AssistPolicyStore {
    return new AssistPolicyStore(
      records.kind(aiRecordKinds['assist-policy']),
      logger,
      changeTimeoutMs,
    )
  }

  async read(): Promise<StoredAssistPolicy> {
    const row = await this.kind.get(POLICY_ROW_ID)
    if (row === null) {
      return { ...AI_ASSIST_POLICY_DEFAULTS, onlineConsents: {}, fingerprintSalt: null }
    }
    const parsed = StoredAssistPolicySchema.safeParse(row.data)
    if (!parsed.success) throw new Error('the stored assistant policy is not readable')
    if (unreadableConsents(row.data, parsed.data)) {
      // The schema read it as no permission. Say so, once.
      if (!this.unreadableConsentLogged) {
        this.unreadableConsentLogged = true
        this.logger.warn(
          'ai-assist stored online permission is not readable: that model online is not used until an administrator allows it again',
        )
      }
    } else {
      this.unreadableConsentLogged = false
    }
    return parsed.data
  }

  /**
   * A change that throws, or does not settle within the bound, rejects for its caller, writes
   * nothing (what it answers after the bound is dropped) and gives the turn to the next one.
   */
  update(change: AssistPolicyChange): Promise<StoredAssistPolicy | null> {
    const written = this.turn.then(async () => {
      const next = await this.bounded(change(await this.read()))
      if (next === null) return null
      const stored = StoredAssistPolicySchema.parse(next)
      await this.kind.put({ id: POLICY_ROW_ID, data: stored })
      return stored
    })
    this.turn = written.then(
      () => undefined,
      () => undefined,
    )
    return written
  }

  private bounded(
    changing: Promise<StoredAssistPolicy | null>,
  ): Promise<StoredAssistPolicy | null> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('a change of the assistant policy did not settle')),
        this.changeTimeoutMs,
      )
      changing.then(resolve, reject).finally(() => clearTimeout(timer))
    })
  }
}
