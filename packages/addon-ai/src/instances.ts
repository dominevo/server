/**
 * The LLM profiles as `integration-instances` (epic 440 step 6, D1013): every profile is one
 * `llm-profiles` record, and the function cap they are configured for is `llm`.
 *
 * A profile is a provider (an account or a machine, `llm-providers`), a model and parameters
 * (planning#880); the connection lives on the provider, so the form carries no connection field.
 * The editor shows the name, the provider, the model and the temperature; the other parameters
 * sit under a collapsed Advanced section. The FORM is flat, because `ConfigFormBuilder` addresses
 * a field by one key: `retry` becomes `retryEnabled` / `retryMaxAttempts`. `updateInstance` folds
 * the flat values back through the SAME save the removed `upsertProfile` ran (`ProfileOps.save`),
 * so a malformed profile is refused here too, and a new or changed model starts from its catalog
 * defaults for every field the operator did not set.
 */
import { randomUUID } from 'node:crypto'
import {
  type ConfigField,
  type ConfigUISchema,
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IntegrationInstanceDescription,
  type IntegrationTestConnectionResult,
  isInstanceOn,
  type LlmGenerateResult,
  type LlmModelDefaults,
  type LlmProfile,
  type LlmProfileField,
  LlmProfileSchema,
  LlmTimeoutDefaults,
  RecordIntegrationInstances,
  type RecordRow,
  type RecordsAccess,
} from '@dominevo/types'
import { type AppleNodeView, withAppleVision } from './apple-profile.js'
import { defaultsForModel } from './catalog/provider-catalog.js'
import { providerTypeOf } from './catalog/provider-types.js'
import { composeProfile } from './compose-profile.js'
import type { DefaultGuard } from './default-watch.js'
import { descriptorOf, type KindDescriptor } from './kinds/descriptors.js'
import { validateProviderConfig } from './kinds/provider-config.js'
import { type ProfileDraft, ProfileStore } from './profile-store.js'
import type { ProviderRecord } from './provider-store.js'
import type { ProfileOps } from './provider.js'
import { aiRecordKinds, LlmProfileBodySchema, type LlmProfileBody } from './record-kinds.js'

const ADDON_ID = 'ai'
const LLM_FUNCTION_CAP = 'llm'
const DEFAULT_KIND = 'openai-compatible'

/**
 * How long `testInstance` waits for the generation. The kernel gives an `integration-instances`
 * method 60 s; the test must answer inside it, or the transport gives up first and the operator
 * reads a transport error for a model that was still loading.
 */
const TEST_BUDGET_MS = 50_000

export interface LlmInstancesDeps {
  readonly store: ProfileStore
  /** The profile save and the probe: what the removed `upsertProfile` / `testProfile` ran. */
  readonly profiles: ProfileOps
  /** The hub's mirror of each node's Apple state: an Apple row's vision flag follows the node NOW. */
  readonly appleNodes?: AppleNodeView
  /** The hub's records door: its owner binds the keychain refs of the profile secrets; its `llm-profiles` kind carries the switch. */
  readonly records: Pick<RecordsAccess, 'kind' | 'owner'>
  readonly testBudgetMs?: number
  /** Told of every change to a profile: it names the defaults the change broke. */
  readonly watch: Pick<DefaultGuard, 'changed'>
}

const NUMBER_FIELDS = [
  'temperature',
  'topP',
  'topK',
  'maxTokens',
  'contextLength',
] as const satisfies readonly (keyof LlmProfile)[]
const BOUND_FIELDS = [
  'timeoutMs',
  'connectTimeoutMs',
  'firstTokenTimeoutMs',
  'idleTimeoutMs',
] as const satisfies readonly (keyof LlmProfile)[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A number the form sent: `undefined` = not sent (keep), `null` = cleared. */
function numberOf(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : undefined
}

function commonFieldDefs(): Readonly<Record<LlmProfileField, readonly ConfigField[]>> {
  return {
    temperature: [
      {
        type: 'number',
        key: 'temperature',
        label: 'Temperature',
        labelKey: 'ai:commonFieldDefs.temperature.label',
        min: 0,
        max: 2,
        step: 0.1,
      },
    ],
    topP: [
      {
        type: 'number',
        key: 'topP',
        label: 'Top P',
        labelKey: 'ai:commonFieldDefs.topP.label',
        min: 0,
        max: 1,
        step: 0.05,
      },
    ],
    topK: [
      {
        type: 'number',
        key: 'topK',
        label: 'Top K',
        labelKey: 'ai:commonFieldDefs.topK.label',
        min: 1,
      },
    ],
    maxTokens: [
      {
        type: 'number',
        key: 'maxTokens',
        label: 'Max output tokens',
        labelKey: 'ai:commonFieldDefs.maxTokens.label',
        min: 1,
      },
    ],
    reasoningEffort: [
      {
        type: 'select',
        key: 'reasoningEffort',
        label: 'Reasoning effort',
        labelKey: 'ai:commonFieldDefs.reasoningEffort.label',
        default: 'default',
        options: [
          {
            value: 'default',
            label: 'Model default',
            labelKey: 'ai:commonFieldDefs.reasoningEffort.o_default.label',
          },
          {
            value: 'off',
            label: 'Off',
            labelKey: 'ai:commonFieldDefs.reasoningEffort.o_off.label',
          },
          {
            value: 'low',
            label: 'Low',
            labelKey: 'ai:commonFieldDefs.reasoningEffort.o_low.label',
          },
          {
            value: 'medium',
            label: 'Medium',
            labelKey: 'ai:commonFieldDefs.reasoningEffort.o_medium.label',
          },
          {
            value: 'high',
            label: 'High',
            labelKey: 'ai:commonFieldDefs.reasoningEffort.o_high.label',
          },
        ],
      },
    ],
    contextLength: [
      {
        type: 'number',
        key: 'contextLength',
        label: 'Context length',
        labelKey: 'ai:commonFieldDefs.contextLength.label',
        min: 512,
        unit: 'tokens',
      },
    ],
    systemPrompt: [
      {
        type: 'textarea',
        key: 'systemPrompt',
        label: 'System prompt',
        labelKey: 'ai:commonFieldDefs.systemPrompt.label',
        rows: 4,
        maxLength: 4000,
        span: 2,
      },
    ],
    timeoutMs: [
      {
        type: 'number',
        key: 'timeoutMs',
        label: 'Total timeout',
        labelKey: 'ai:commonFieldDefs.timeoutMs.label',
        min: 1000,
        default: LlmTimeoutDefaults.totalMs,
        unit: 'ms',
      },
    ],
    connectTimeoutMs: [
      {
        type: 'number',
        key: 'connectTimeoutMs',
        label: 'Connect timeout',
        labelKey: 'ai:commonFieldDefs.connectTimeoutMs.label',
        min: 500,
        default: LlmTimeoutDefaults.connectMs,
        unit: 'ms',
      },
    ],
    firstTokenTimeoutMs: [
      {
        type: 'number',
        key: 'firstTokenTimeoutMs',
        label: 'First-token timeout',
        labelKey: 'ai:commonFieldDefs.firstTokenTimeoutMs.label',
        min: 1000,
        default: LlmTimeoutDefaults.firstTokenMs,
        unit: 'ms',
      },
    ],
    idleTimeoutMs: [
      {
        type: 'number',
        key: 'idleTimeoutMs',
        label: 'Idle timeout',
        labelKey: 'ai:commonFieldDefs.idleTimeoutMs.label',
        min: 1000,
        default: LlmTimeoutDefaults.idleMs,
        unit: 'ms',
      },
    ],
    retry: [
      {
        type: 'boolean',
        key: 'retryEnabled',
        label: 'Retry a failed call',
        labelKey: 'ai:commonFieldDefs.retryEnabled.label',
      },
      {
        type: 'number',
        key: 'retryMaxAttempts',
        label: 'Attempts',
        labelKey: 'ai:commonFieldDefs.retryMaxAttempts.label',
        min: 1,
        max: 5,
        default: 1,
        showWhen: { field: 'retryEnabled', equals: true },
      },
    ],
    toolsEnabled: [
      {
        type: 'boolean',
        key: 'toolsEnabled',
        label: 'Allow tools',
        labelKey: 'ai:commonFieldDefs.toolsEnabled.label',
      },
    ],
  }
}

/** What the profile form lists as a provider to pick. */
export interface ProviderChoice {
  readonly id: string
  readonly name: string
  readonly kind: string
}

/** The fields shown up front; everything else sits under "Advanced". */
const PRIMARY_FIELDS: ReadonlySet<LlmProfileField> = new Set(['temperature'])

/**
 * The create/edit form of a profile: the operator sees a name, the provider, a model and the
 * temperature; every other parameter is under a collapsed "Advanced" section. The provider owns
 * the connection (endpoint, key, node), so no connection field appears here. The fields the wire
 * of the provider's kind carries come from its descriptor.
 */
export function formSchemaOf(
  descriptor: KindDescriptor,
  providers: readonly ProviderChoice[],
): ConfigUISchema {
  const defs = commonFieldDefs()
  const primary = descriptor.profileFields.filter((f) => PRIMARY_FIELDS.has(f))
  const rest = descriptor.profileFields.filter((f) => !PRIMARY_FIELDS.has(f))
  const advanced: ConfigField[] = rest.flatMap((field) => defs[field])
  if (descriptor.visionEditable) {
    advanced.unshift({
      type: 'boolean',
      key: 'supportsVision',
      label: 'Understands images',
      labelKey: 'ai:formSchemaOf.supportsVision.label',
    })
  }
  return {
    sections: [
      {
        id: 'general',
        title: 'Profile',
        titleKey: 'ai:formSchemaOf.s_general.title',
        fields: [
          {
            type: 'text',
            key: 'name',
            label: 'Name',
            labelKey: 'ai:general.name.label',
            required: true,
          },
          {
            type: 'select',
            key: 'providerId',
            label: 'Provider',
            labelKey: 'ai:general.providerId.label',
            required: true,
            options: providers.map((p) => ({ value: p.id, label: p.name })),
          },
          {
            type: 'text',
            key: 'model',
            label: 'Model',
            labelKey: 'ai:general.model.label',
            required: false,
          },
          ...primary.flatMap((field) => defs[field]),
        ],
      },
      ...(advanced.length > 0
        ? [
            {
              id: 'advanced',
              title: 'Advanced',
              titleKey: 'ai:formSchemaOf.s_advanced.title',
              style: 'accordion' as const,
              defaultCollapsed: true,
              fields: advanced,
            },
          ]
        : []),
    ],
  }
}

/** The flat form values of one stored row. */
function valuesOfRow(
  row: RecordRow<LlmProfileBody>,
  supportsVision: boolean,
): Record<string, unknown> {
  const { retry, addonId: _stamp, enabled: _stored, apiKey: _slot, modelRef, ...common } = row.data
  return {
    ...common,
    supportsVision,
    ...(modelRef !== undefined ? { modelRef } : {}),
    retryEnabled: retry.enabled,
    retryMaxAttempts: retry.maxAttempts,
  }
}

/** The kind id the instances list reports: a profile has no kind of its own any more. */
const PROFILE_KIND = 'llm-profile'

/** A profile row seen with its provider; `null` provider = the provider is gone. */
function viewOf(
  row: RecordRow<LlmProfileBody>,
  provider: ProviderRecord | null,
  nodes: AppleNodeView | undefined,
): IntegrationInstance {
  const composed = provider === null ? null : composeProfile(row.id, row.data, provider)
  const live = composed === null ? null : (withAppleVision([composed], nodes)[0] ?? composed)
  const checked =
    composed === null ? null : validateProviderConfig(composed.kind, composed.providerConfig)
  return {
    id: row.id,
    name: row.data.name,
    configured: checked !== null && checked.ok && row.data.model.trim().length > 0,
    enabled: isInstanceOn(row.id),
    kind: PROFILE_KIND,
    formValues: valuesOfRow(row, live?.supportsVision ?? row.data.supportsVision),
  }
}

/** The starting values of a model: the catalog's row for it, or the reasoning heuristic of local servers. */
function modelDefaultsOf(provider: ProviderRecord, model: string): LlmModelDefaults {
  const spec = providerTypeOf(provider.providerType)
  return spec === null || model.trim().length === 0 ? {} : defaultsForModel(spec, model)
}

/** Did the operator set this field to something other than what the draft had? */
function setByOperator(
  key: string,
  values: Readonly<Record<string, unknown>>,
  base: Readonly<Record<string, unknown>> | null,
): boolean {
  const sent = values[key]
  if (sent === undefined || sent === null || sent === '' || sent === 'default') return false
  return base === null || base[key] !== sent
}

/**
 * Fold flat form values over `base` (the stored profile, or a blank one) into a draft. A value the
 * operator did not touch is left alone; when the model is new (a create, or a changed model) the
 * fields the operator did not set take the model's starting defaults instead.
 */
export function draftFromValues(
  base: ProfileDraft,
  isNew: boolean,
  descriptor: KindDescriptor,
  provider: ProviderRecord,
  values: Readonly<Record<string, unknown>>,
  name: string | undefined,
): ProfileDraft {
  const next: Record<string, unknown> = { ...base, providerId: provider.id }
  if (name !== undefined) next.name = name
  else if (typeof values.name === 'string' && values.name.length > 0) next.name = values.name
  if (typeof values.model === 'string') next.model = values.model
  if (descriptor.visionEditable && typeof values.supportsVision === 'boolean') {
    next.supportsVision = values.supportsVision
  }
  if (typeof values.toolsEnabled === 'boolean') next.toolsEnabled = values.toolsEnabled
  for (const key of NUMBER_FIELDS) {
    const sent = numberOf(values[key])
    if (sent === null) delete next[key]
    else if (sent !== undefined) next[key] = sent
  }
  for (const key of BOUND_FIELDS) {
    const sent = numberOf(values[key])
    if (typeof sent === 'number') next[key] = sent
  }
  if ('systemPrompt' in values) {
    const sent = values.systemPrompt
    if (typeof sent === 'string' && sent.length > 0) next.systemPrompt = sent
    else delete next.systemPrompt
  }
  if ('reasoningEffort' in values) {
    const parsed = LlmProfileSchema.shape.reasoningEffort.safeParse(values.reasoningEffort)
    if (parsed.success && parsed.data !== undefined) next.reasoningEffort = parsed.data
    else delete next.reasoningEffort
  }
  if ('retryEnabled' in values || 'retryMaxAttempts' in values) {
    const attempts = numberOf(values.retryMaxAttempts)
    next.retry = {
      enabled: values.retryEnabled === true,
      maxAttempts: typeof attempts === 'number' ? attempts : base.retry.maxAttempts,
    }
  }
  if (isRecord(values.modelRef)) next.modelRef = values.modelRef
  const modelChanged = isNew || next.model !== base.model
  if (modelChanged && typeof next.model === 'string') {
    const defaults = modelDefaultsOf(provider, next.model)
    const baseFields: Readonly<Record<string, unknown>> | null = isNew ? null : { ...base }
    if (defaults.maxTokens !== undefined && !setByOperator('maxTokens', values, baseFields)) {
      next.maxTokens = defaults.maxTokens
    }
    if (
      defaults.contextLength !== undefined &&
      !setByOperator('contextLength', values, baseFields)
    ) {
      next.contextLength = defaults.contextLength
    }
    if (
      defaults.reasoningEffort !== undefined &&
      !setByOperator('reasoningEffort', values, baseFields)
    ) {
      next.reasoningEffort = defaults.reasoningEffort
    }
    if (
      descriptor.visionEditable &&
      defaults.supportsVision !== undefined &&
      !setByOperator('supportsVision', values, baseFields)
    ) {
      next.supportsVision = defaults.supportsVision
    }
  }
  const { id: _id, enabled, ...body } = next
  const parsed = LlmProfileBodySchema.parse(body)
  const { apiKey: _legacy, enabled: _unused, ...stored } = parsed
  return {
    ...stored,
    id: base.id,
    enabled: typeof enabled === 'boolean' ? enabled : base.enabled,
  }
}

function blankDraft(id: string, name: string, providerId: string, enabled: boolean): ProfileDraft {
  const {
    apiKey: _slot,
    enabled: _stored,
    ...body
  } = LlmProfileBodySchema.parse({
    name,
    addonId: ADDON_ID,
    model: '',
    supportsVision: false,
    providerId,
  })
  return { ...body, id, enabled }
}

function testOutcome(result: LlmGenerateResult): IntegrationTestConnectionResult {
  if (result.ok) {
    return {
      success: true,
      status: 'validated',
      latencyMs: result.latencyMs,
      detail: `${result.model} answered`,
    }
  }
  const rejected =
    result.code === 'auth' || result.code === 'bad-request' || result.code === 'no-profile'
  return {
    success: false,
    status: rejected ? 'rejected' : 'inconclusive',
    error: result.message,
  }
}

const LLM_DESCRIPTION: IntegrationInstanceDescription = {
  role: 'services',
  instanceMode: 'multiple',
  kind: 'llm-profile',
  canTest: true,
  mintsId: true,
  kinds: [
    {
      id: PROFILE_KIND,
      label: 'Model profile',
      functionCap: LLM_FUNCTION_CAP,
      canTest: true,
      // The provider choice and the model are drawn together by the client (icons, models listed
      // from the provider); the plain form leaves those two fields out.
      widgets: [{ id: 'ai/profile-provider-model', placement: 'connection' }],
    },
  ],
}

export function createLlmInstances(deps: LlmInstancesDeps): IIntegrationInstancesProvider {
  const { store, profiles } = deps
  const budgetMs = deps.testBudgetMs ?? TEST_BUDGET_MS

  const rowSwitch = new RecordIntegrationInstances(deps.records, aiRecordKinds['llm-profiles'], {
    description: LLM_DESCRIPTION,
    formSchema: () => formSchemaOf(requireDescriptor(DEFAULT_KIND), []),
    initialBody: (id) => {
      throw new Error(`profile "${id}" not found`)
    },
    kindOf: () => PROFILE_KIND,
    configured: (body) => body.model.trim().length > 0,
  })
  // Also once per profile when the registry has answered at the boot: until then no switch is known,
  // so a default that a restart or the boot itself repaired is found here and its alert closed.
  rowSwitch.onSwitched((id) => deps.watch.changed(id))

  function requireDescriptor(kind: string): KindDescriptor {
    const descriptor = descriptorOf(kind)
    if (descriptor === null) throw new Error(`this provider serves no kind "${kind}"`)
    return descriptor
  }

  async function requireProvider(id: string): Promise<ProviderRecord> {
    const provider = await store.providers.getById(id)
    if (provider === null) throw new Error(`provider "${id}" not found`)
    return provider
  }

  async function providerById(): Promise<Map<string, ProviderRecord>> {
    return new Map((await store.providers.list()).map((p) => [p.id, p]))
  }

  async function row(id: string): Promise<RecordRow<LlmProfileBody>> {
    const found = (await store.rows()).find((r) => r.id === id)
    if (found === undefined) throw new Error(`profile "${id}" not found`)
    return found
  }

  return {
    describe: async () => LLM_DESCRIPTION,

    instanceFormSchema: async ({ id }) => {
      const providers = await store.providers.list()
      const stored = id === null ? null : await row(id)
      const current =
        stored === null ? undefined : providers.find((p) => p.id === stored.data.providerId)
      const descriptor = requireDescriptor(current?.kind ?? providers[0]?.kind ?? DEFAULT_KIND)
      return formSchemaOf(
        descriptor,
        providers.map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
      )
    },

    listInstances: async () => {
      const byId = await providerById()
      return (await store.rows()).map((r) =>
        viewOf(r, byId.get(r.data.providerId) ?? null, deps.appleNodes),
      )
    },

    getInstance: async ({ id }) => {
      const found = (await store.rows()).find((r) => r.id === id)
      if (found === undefined) return null
      const provider = await store.providers.getById(found.data.providerId)
      return viewOf(found, provider, deps.appleNodes)
    },

    createInstance: async ({ id, name, values }) => {
      const minted = id ?? `llm-${randomUUID().slice(0, 8)}`
      if ((await store.getById(minted)) !== null) throw new Error(`profile "${minted}" exists`)
      const providerId = typeof values?.providerId === 'string' ? values.providerId : ''
      if (providerId === '') throw new Error('choose the provider this profile runs on')
      const provider = await requireProvider(providerId)
      const descriptor = requireDescriptor(provider.kind)
      const draft = draftFromValues(
        blankDraft(minted, name, provider.id, true),
        true,
        descriptor,
        provider,
        values ?? {},
        name,
      )
      await profiles.save(draft)
      return { id: minted }
    },

    updateInstance: async ({ id, name, values }) => {
      const existing = await row(id)
      const providerId =
        typeof values.providerId === 'string' && values.providerId !== ''
          ? values.providerId
          : existing.data.providerId
      const provider = await requireProvider(providerId)
      const { apiKey: _slot, enabled: _stored, ...body } = existing.data
      const base: ProfileDraft = { ...body, id, enabled: isInstanceOn(id) }
      await profiles.save(
        draftFromValues(base, false, requireDescriptor(provider.kind), provider, values, name),
      )
      deps.watch.changed(id)
      return { ok: true as const }
    },

    // The one switch (D1066): the registry row's, which the hub writes before it notifies this
    // provider. The helper only mirrors it into this process; the record is never touched.
    setInstanceEnabled: (input) => rowSwitch.setInstanceEnabled(input),

    deleteInstance: async ({ id }) => {
      await store.delete(id)
      deps.watch.changed(id)
      return { ok: true as const }
    },

    testInstance: async ({ id }) => {
      if (id === null) {
        return {
          success: false,
          status: 'unsupported',
          error:
            'Save the profile first: the test runs a real generation against the stored profile',
        }
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const gaveUp = new Promise<IntegrationTestConnectionResult>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            success: false,
            status: 'inconclusive',
            error: `no answer within ${String(Math.round(budgetMs / 1000))} s; the model may still be loading`,
          })
        }, budgetMs)
      })
      try {
        const ran = profiles.test(id).then((result) => testOutcome(result))
        return await Promise.race([ran, gaveUp])
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    },
  }
}
