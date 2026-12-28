/**
 * Usage-accounting seam (spec §6). Implemented by the UsageStore (Task 13);
 * faked in the provider suite. Every generate/generateVision call — success OR
 * failure — writes exactly one row. Token counts only (no costUsd in v1).
 */
import type {
  AiAssistPeopleUsageRow,
  AiAssistReach,
  LlmErrorCode,
  LlmGenerateErr,
  LlmProfileKind,
  LlmUsageRollup,
} from '@dominevo/types'
import type { UsageBody } from '../record-kinds.js'

export interface UsageRowInput {
  readonly ts: number
  readonly consumer: string
  readonly profileId?: string
  readonly kind?: LlmProfileKind
  readonly model?: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly latencyMs: number
  readonly ok: boolean
  readonly errorCode?: LlmErrorCode
  readonly imageCount: number
  /** Set only on a run a person asked for (`ai-assist`). */
  readonly userId?: string
  readonly appId?: string
  readonly verb?: 'generate' | 'translate' | 'chat'
  /** Where it went (`ai-assist`). */
  readonly reach?: AiAssistReach
  /** The functions of the home a chat used: which, and how each ended. */
  readonly functions?: UsageBody['functions']
}

export interface PeopleUsageWindow {
  readonly since?: number
  readonly until?: number
}

/** What is read back about people's runs. Apart from `UsageRecorder`: only `ai-assist` reads it. */
export interface PeopleUsageReader {
  /** Per day, person and app. Rows that name no person are not people's runs. */
  rollupPeople(window: PeopleUsageWindow): Promise<AiAssistPeopleUsageRow[]>
  /** Tokens (in + out) each person used ONLINE on rows at or after `since`. Throws when the read fails. */
  tokensByPerson(since: number): Promise<ReadonlyMap<string, number>>
}

export interface UsageFilter {
  readonly since?: number
  readonly until?: number
  readonly consumer?: string
  readonly profileId?: string
}

export interface UsageRecorder {
  record(row: UsageRowInput): Promise<void>
  rollup(filter: UsageFilter): Promise<LlmUsageRollup[]>
}

/** Budget enforcement is v2 — the gate ships as a pre-dispatch hook (spec §6). */
export interface BudgetGate {
  check(consumer: string): Promise<LlmGenerateErr | null>
}

export const allowAllBudgetGate: BudgetGate = { check: async () => null }
