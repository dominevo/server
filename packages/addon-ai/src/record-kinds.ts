/**
 * Record kinds owned by the AI addon (records plan phase 2, steps 2-6).
 *
 * Each kind replaced the legacy `ai:*` collection of the same name; the records
 * migration that copied them is closed (D900).
 */

import {
  AccountQuotaSchema,
  AiAssistReachSchema,
  defineRecordKinds,
  LlmDefaultSchema,
  LlmErrorCodeSchema,
  LlmProfileKindSchema,
  LlmProfileSchema,
  LlmProviderConfigSchema,
  ManagedModelRefSchema,
  RECORD_MAX_DATA_BYTES,
} from '@dominevo/types'
import { z } from 'zod'
import { StoredChoicesSchema } from './assist/choices-schema.js'
import { StoredAssistPolicySchema } from './assist/cloud-consent.js'
import { StoredOwnAccountSchema, StoredOwnSwitchSchema } from './own/own-schema.js'
import { StoredQuotaSchema } from './quota/quota-schema.js'
import { StoredConversationSchema } from './test-chat/chat-schema.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** How long a usage row is kept; the engine's TTL sweep ages it out from its own `at`. */
export const USAGE_RETENTION_MS = 90 * DAY_MS

/**
 * An LLM provider row: one account with a vendor or one machine the operator runs
 * (planning#880). The id is the record id; `providerType` is a catalog type
 * (`catalog/provider-types.ts`). The `apiKey` and each extra header's value are
 * keychain-backed: the records facade stores the value in the keychain and the row only
 * ever holds a marker (D878, D879). `providerConfig` carries neither (provider-store.ts
 * moves them in and out); it holds the endpoint, node and runtime tuning.
 */
export const LlmProviderBodySchema = z.object({
  providerType: LlmProfileKindSchema,
  name: z.string(),
  providerConfig: LlmProviderConfigSchema.default({}),
  apiKey: z.string().optional().meta({ secret: true }),
  /** No `value` = a header saved empty; the keychain holds no empty value. */
  extraHeaders: z
    .array(
      z.object({
        name: z.string().min(1),
        value: z.string().optional().meta({ secret: true }),
      }),
    )
    .optional(),
  /** The administrator's word on whether the provider may use what it is sent. Absent = none given. */
  usesYourData: z.boolean().optional(),
  /** The limits an administrator declared for the account. What it used is `account-quotas`. */
  quota: AccountQuotaSchema.optional(),
})
export type LlmProviderBody = z.infer<typeof LlmProviderBodySchema>

/**
 * An LLM profile row: a provider, a model and the parameters. The id is the record id.
 * What the provider owns (endpoint, key, node) is NOT here: the store composes it back
 * into the `LlmProfile` the dispatch reads (profile-store.ts). `modelRef` is the pinned
 * model a `managed-local` provider runs, the one provider-side fact that belongs to a
 * profile.
 */
export const LlmProfileBodySchema = LlmProfileSchema.omit({
  id: true,
  kind: true,
  providerConfig: true,
  providerId: true,
  providerType: true,
}).extend({
  providerId: z.string(),
  modelRef: ManagedModelRefSchema.optional(),
  // The switch is the registry row's (D1066); a body written before that may still carry it.
  enabled: z.boolean().optional(),
  /**
   * The keychain slot of a row written before providers existed (the key then lived on the
   * profile). Declared ONLY so the `ai/2026-12-02-profiles-to-providers` migration can resolve
   * it and move the value to the provider's own slot; a migrated row never carries it.
   */
  apiKey: z.string().optional().meta({ secret: true }),
})
export type LlmProfileBody = z.infer<typeof LlmProfileBodySchema>

/** A marker: its PRESENCE is the fact (the first-boot seed, a broken default already told). */
export const LlmMetaBodySchema = z.object({ at: z.number() })
export type LlmMetaBody = z.infer<typeof LlmMetaBodySchema>

/** One LLM call. The call time is the record's own `at` (the TTL clock), not a body field. */
export const UsageBodySchema = z.object({
  consumer: z.string(),
  profileId: z.string().optional(),
  kind: LlmProfileKindSchema.optional(),
  model: z.string().optional(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  latencyMs: z.number(),
  ok: z.boolean(),
  errorCode: LlmErrorCodeSchema.optional(),
  imageCount: z.number(),
  /** A run a PERSON asked for (`ai-assist`): who, through which app, and which verb. Never text. */
  userId: z.string().optional(),
  appId: z.string().optional(),
  verb: z.enum(['generate', 'translate', 'chat']).optional(),
  /** Where a person's run went. Only what went online counts in their day; a row without it does. */
  reach: AiAssistReachSchema.optional(),
  /** The functions of the home a chat used: which, and how each ended. Never what was asked. */
  functions: z.array(z.object({ function: z.string(), outcome: z.string() })).optional(),
})
export type UsageBody = z.infer<typeof UsageBodySchema>

export const aiRecordKinds = defineRecordKinds({
  'llm-meta': {
    schema: LlmMetaBodySchema,
    class: 'config',
    writeTrigger:
      'the seededDefaults marker, once, after the first-boot profile seed; a default-broken:<selector> marker when administrators were told that a default does not work',
    device: 'none',
    at: 'none',
    retention: {
      none: 'nothing deletes the seed marker: its PRESENCE stops the seed running again, so losing it re-seeds a profile the operator may have deleted on purpose; a default-broken marker goes when that default works again or is cleared, so there is at most one per default',
    },
  },
  'llm-defaults': {
    schema: LlmDefaultSchema,
    class: 'config',
    writeTrigger:
      'an operator (or a consumer default) pins a profile for a selector — the row id IS the selector key, so set() replaces',
    device: 'none',
    at: 'none',
    retention: {
      none: 'a row goes only on set(selector, null), the explicit unpin; bounded by the number of selectors the product defines',
    },
  },
  chats: {
    schema: StoredConversationSchema,
    class: 'audit',
    writeTrigger:
      'an operator sends a persistent test-chat turn — one row per conversation, messages[] replayed into the model each turn',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'user', fields: ['userId'] }],
    retention: {
      owner: 'ai',
      reason:
        'operator knob: max-age days and/or max-count per user (addon global settings), pruned on write and on the addon 24h sweep',
    },
    // A conversation embeds image thumbnails, so it can pass the 64 KiB default.
    maxDataBytes: RECORD_MAX_DATA_BYTES,
  },
  'llm-providers': {
    schema: LlmProviderBodySchema,
    secretArrayKeys: { extraHeaders: 'name' },
    class: 'config',
    writeTrigger:
      'an operator adds or edits an LLM provider (an account or a machine: endpoint, credentials, node); plus the one-shot LAN Ollama seed on first boot',
    device: 'none',
    at: 'none',
    retention: {
      none: 'a row goes only on an explicit operator delete (refused while a profile uses it); the apiKey and the extra header values are keychain markers and go with it',
    },
  },
  'llm-profiles': {
    schema: LlmProfileBodySchema,
    class: 'config',
    writeTrigger:
      'an operator creates or edits an LLM profile (provider, model, parameters); plus the one-shot LAN Ollama seed on first boot',
    device: 'none',
    at: 'none',
    retention: {
      none: 'a row goes only on an explicit operator delete',
    },
    entry: { title: 'LLM profiles' },
  },
  'assist-policy': {
    schema: StoredAssistPolicySchema,
    class: 'config',
    writeTrigger:
      'an administrator saves what people are served with: the ordered list of profiles of each ability with the destination every online one was allowed for, what each may do, and the bounds per person; one row, replaced on every save, and written by the hub itself to mint the salt of its destination fingerprints and to withdraw a permission whose destination moved',
    device: 'none',
    at: 'none',
    retention: {
      none: 'one row for the hub; absent means the defaults (no profile in any list, nothing online)',
    },
  },
  'assist-choices': {
    schema: StoredChoicesSchema,
    class: 'config',
    writeTrigger:
      'a person picks who answers them for one ability, or whether accounts of their own come first; one row per person, its id is theirs',
    device: 'none',
    at: 'none',
    retention: {
      none: 'one small row per person who picked something; it goes when the person is removed',
    },
  },
  // The name begins with `personal-`: what it holds is one person's, and no administrator reads it.
  'personal-ai-accounts': {
    schema: StoredOwnAccountSchema,
    class: 'config',
    writeTrigger:
      'a person links an account of their own with an AI service, changes its key, models or mark, or tries it again; and the hub itself, when the service says that the key or the quota does not hold, and once a minute at most while it answers',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'person', fields: ['userId', 'service'] }],
    retention: {
      none: 'one row per person and service, at most eight per person; it goes with its key when they remove the account, or when the person is removed',
    },
  },
  'own-accounts-switch': {
    schema: StoredOwnSwitchSchema,
    class: 'config',
    writeTrigger: 'an administrator says whether people may use AI accounts of their own',
    device: 'none',
    at: 'none',
    retention: { none: 'one row for the hub; absent means that they may' },
  },
  'account-quotas': {
    schema: StoredQuotaSchema,
    class: 'ledger',
    writeTrigger:
      'a request to a service online whose account has a declared limit (counted before it is sent, corrected by its answer), and a provider that says its quota is used up; one row per account, replaced',
    device: 'none',
    at: 'none',
    retention: {
      none: 'one row per provider online, deleted with the provider or when its key or address changes; a row holds only the current windows, in slices',
    },
  },
  usage: {
    schema: UsageBodySchema,
    class: 'audit',
    writeTrigger:
      'one row per completed LLM call — consumer, profile, kind, token counts, latency and error code; a run a person asked for also names the person, the app, the verb and the functions it used with how each ended, never any text',
    device: 'none',
    at: 'required',
    retention: { ttlMs: USAGE_RETENTION_MS, from: 'at' },
  },
})
