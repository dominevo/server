/**
 * What the administrator decided about the assistant people use: one row of `assist-policy`.
 *
 * An absent row is the defaults (no profile chosen, online services off). A row that does not
 * parse and a read that fails both THROW: the callers answer `unknown` / `error`, never "not
 * configured" and never the defaults, which would serve people under bounds nobody set.
 */
import {
  AI_ASSIST_POLICY_DEFAULTS,
  type AiAssistPolicy,
  AiAssistPolicySchema,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { aiRecordKinds } from '../record-kinds.js'

const POLICY_ROW_ID = 'policy'

export interface AssistPolicyReader {
  read(): Promise<AiAssistPolicy>
}

export interface AssistPolicyAccess extends AssistPolicyReader {
  write(policy: AiAssistPolicy): Promise<void>
}

export class AssistPolicyStore implements AssistPolicyAccess {
  constructor(private readonly kind: RecordKindHandle<AiAssistPolicy>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): AssistPolicyStore {
    return new AssistPolicyStore(records.kind(aiRecordKinds['assist-policy']))
  }

  async read(): Promise<AiAssistPolicy> {
    const row = await this.kind.get(POLICY_ROW_ID)
    if (row === null) return { ...AI_ASSIST_POLICY_DEFAULTS }
    const parsed = AiAssistPolicySchema.safeParse(row.data)
    if (!parsed.success) throw new Error('the stored assistant policy is not readable')
    return parsed.data
  }

  async write(policy: AiAssistPolicy): Promise<void> {
    await this.kind.put({ id: POLICY_ROW_ID, data: AiAssistPolicySchema.parse(policy) })
  }
}
