/**
 * What the administrator decided about the assistant people use: one row of `assist-policy`,
 * with the online destination the switch was turned on for (`cloud-consent.ts`).
 *
 * An absent row is the defaults (no profile chosen, online services off). A row that does not
 * parse and a read that fails both THROW: the callers answer `unknown` / `error`, never "not
 * configured" and never the defaults, which would serve people under bounds nobody set.
 */
import {
  AI_ASSIST_POLICY_DEFAULTS,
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

export class AssistPolicyStore implements AssistPolicyAccess {
  /** The change running now and those before it, settled. */
  private turn: Promise<void> = Promise.resolve()

  constructor(private readonly kind: RecordKindHandle<StoredAssistPolicy>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): AssistPolicyStore {
    return new AssistPolicyStore(records.kind(aiRecordKinds['assist-policy']))
  }

  async read(): Promise<StoredAssistPolicy> {
    const row = await this.kind.get(POLICY_ROW_ID)
    if (row === null) {
      return { ...AI_ASSIST_POLICY_DEFAULTS, cloudConsent: null, fingerprintSalt: null }
    }
    const parsed = StoredAssistPolicySchema.safeParse(row.data)
    if (!parsed.success) throw new Error('the stored assistant policy is not readable')
    return parsed.data
  }

  update(change: AssistPolicyChange): Promise<StoredAssistPolicy | null> {
    const written = this.turn.then(async () => {
      const next = await change(await this.read())
      if (next === null) return null
      const stored = StoredAssistPolicySchema.parse(next)
      await this.kind.put({ id: POLICY_ROW_ID, data: stored })
      return stored
    })
    // A change that failed gives the turn to the next one all the same.
    this.turn = written.then(
      () => undefined,
      () => undefined,
    )
    return written
  }
}
