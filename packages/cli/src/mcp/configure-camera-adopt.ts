/**
 * `configure_camera_scan` and `configure_camera_adopt` (planning#1206).
 *
 * Scan: the hub's own all-provider discovery, read as a list the assistant can act on:
 * per candidate the provider, where it would land, what it still needs (parameter NAMES,
 * never values), whether it can be picked and why not.
 *
 * Adopt: one confirm-token write that takes candidate ids from a fresh scan (never a
 * candidate body from the model), or a provider plus manual fields. The path is the one the
 * admin UI takes: `adoptDevice` for a discovered device, `createInstance` for a candidate
 * that is an integration to set up, `createDevice` for a manual add, each WITH the
 * integration the device belongs to. After the writes the device list (or the integration
 * list) is read again and every candidate is answered adopted / failed / not-found-after-adopt:
 * nothing is called adopted that was not read back. This phase takes no password: a candidate
 * that needs a secret is answered `needs-secret` with the admin-UI page.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { DryRunOutcome, GatedResult, GatedToolSpec, HubClient } from '@dominevo/develop'
import { z } from 'zod'
import type { McpContext, ToolTextResult } from './context.js'
import {
  createInstanceFor,
  defaultInstanceName,
  deviceReadBack,
  integrationReadBack,
  resolveInstanceKind,
  resolveLanding,
  type Landing,
} from './configure-camera-landing.js'
import {
  describeLanding,
  landingProblem,
  manualAdd,
  planAdd,
  providerPage,
  type AddCameraArgs,
} from './configure-cameras.js'
import {
  formFields,
  looksLikeCredentialName,
  runGatedAdmin,
  secretRequired,
  type FormField,
  type SecretRequired,
  withAdminHub,
  type RefusedToolResult,
} from './configure-support.js'
import { cap, readQuery, reasonOf, type NoSessionResult } from './ops-hub.js'
import { text } from './tool-result.js'

export const SCAN_CAMERA_TOOL = 'configure_camera_scan'
export const ADOPT_CAMERA_TOOL = 'configure_camera_adopt'

const MAX_SCAN_CANDIDATES = 200
const SETUP_MARKER = 'setupIntegration'
const ID_SEPARATOR = '::'

const ScanCandidateShape = z.looseObject({
  stableId: z.string(),
  type: z.string(),
  suggestedName: z.string(),
  prefilledConfig: z.record(z.string(), z.unknown()),
  alreadyOnboarded: z.boolean().optional(),
  onboardedDeviceId: z.number().optional(),
  onboardedName: z.string().optional(),
  setupIntegration: z.boolean().optional(),
  parentStableId: z.string().optional(),
  selectable: z.boolean().optional(),
  needsParams: z.array(z.string()).optional(),
})

const ScanShape = z.looseObject({
  groups: z.array(
    z.looseObject({
      addonId: z.string(),
      label: z.string(),
      candidates: z.array(ScanCandidateShape),
      error: z.string().nullable(),
    }),
  ),
})

const AdoptedDeviceShape = z.looseObject({ id: z.number(), name: z.string() })

type ScanCandidate = z.infer<typeof ScanCandidateShape>

interface ScannedCandidate {
  readonly candidateId: string
  readonly addonId: string
  readonly label: string
  readonly candidate: ScanCandidate
}

interface ProviderScanError {
  readonly addonId: string
  readonly error: string
}

type ScanRead =
  | {
      readonly ok: true
      readonly candidates: readonly ScannedCandidate[]
      readonly providerErrors: readonly ProviderScanError[]
    }
  | { readonly ok: false; readonly reason: string }

export function candidateIdOf(addonId: string, stableId: string): string {
  return `${addonId}${ID_SEPARATOR}${stableId}`
}

function splitCandidateId(id: string): { addonId: string; stableId: string } | null {
  const at = id.indexOf(ID_SEPARATOR)
  if (at <= 0 || at + ID_SEPARATOR.length >= id.length) return null
  return {
    addonId: id.slice(0, at),
    stableId: id.slice(at + ID_SEPARATOR.length),
  }
}

async function scanAll(client: HubClient): Promise<ScanRead> {
  let raw: unknown
  try {
    // A scan of the local network: it changes no hub state.
    raw = await client.call('POST', 'deviceManager.discoverAllProviders', {})
  } catch (err) {
    return { ok: false, reason: reasonOf(err) }
  }
  const parsed = ScanShape.safeParse(raw)
  if (!parsed.success) return { ok: false, reason: 'the hub answered in an unexpected shape' }
  return {
    ok: true,
    candidates: parsed.data.groups.flatMap((g) =>
      g.candidates.map((candidate) => ({
        candidateId: candidateIdOf(g.addonId, candidate.stableId),
        addonId: g.addonId,
        label: g.label,
        candidate,
      })),
    ),
    providerErrors: parsed.data.groups.flatMap((g) =>
      g.error === null ? [] : [{ addonId: g.addonId, error: g.error }],
    ),
  }
}

function isSetupCandidate(c: ScanCandidate): boolean {
  return c.setupIntegration === true || c.prefilledConfig[SETUP_MARKER] === true
}

export type CandidateVerdict =
  | { readonly kind: 'adoptable' }
  | { readonly kind: 'blocked'; readonly reason: string }
  /** `params` is EVERYTHING the candidate needs: the operator finishes the whole form in the admin UI. */
  | { readonly kind: 'needs-secret'; readonly params: readonly string[] }
  | { readonly kind: 'needs-params'; readonly params: readonly string[] }

/** A parameter name that reads as a credential, a key or a pairing code: the fallback only. */
const SECRET_PARAM = /key|code|pin$|psk|pairing|otp/i

function isSecretParam(name: string, fields: readonly FormField[] | null): boolean {
  const field = fields?.find((f) => f.key === name)
  if (field !== undefined) return field.secret
  return looksLikeCredentialName(name) || SECRET_PARAM.test(name)
}

/** What this tool can do with a candidate as it is. `fields` is the provider's creation form. */
export function judge(c: ScanCandidate, fields: readonly FormField[] | null): CandidateVerdict {
  if (c.alreadyOnboarded === true) {
    return {
      kind: 'blocked',
      reason: `already added${c.onboardedName !== undefined ? ` as "${c.onboardedName}"` : ''}${c.onboardedDeviceId !== undefined ? ` (device ${c.onboardedDeviceId})` : ''}`,
    }
  }
  if (c.selectable === false) {
    return {
      kind: 'blocked',
      reason: 'the provider shows it for context and does not allow picking it',
    }
  }
  const needs = c.needsParams ?? []
  if (needs.some((n) => isSecretParam(n, fields))) return { kind: 'needs-secret', params: needs }
  if (needs.length > 0) return { kind: 'needs-params', params: needs }
  return { kind: 'adoptable' }
}

/** The provider's creation form per (provider, type), read once per call. */
type FieldsFor = (item: ScannedCandidate) => Promise<readonly FormField[] | null>

function fieldReader(client: HubClient): FieldsFor {
  const cache = new Map<string, Promise<readonly FormField[] | null>>()
  return (item) => {
    const key = `${item.addonId}${ID_SEPARATOR}${item.candidate.type}`
    const hit = cache.get(key)
    if (hit !== undefined) return hit
    const read = readQuery(
      client,
      'deviceManager.getCreationSchema',
      { addonId: item.addonId, type: item.candidate.type },
      z.unknown(),
    ).then((r) => (r.ok ? formFields(r.value) : null))
    cache.set(key, read)
    return read
  }
}

// ---------------------------------------------------------------------------
// configure_camera_scan

export interface ScanCandidateView {
  readonly candidateId: string
  readonly provider: { readonly addonId: string; readonly label: string }
  readonly stableId: string
  readonly type: string
  readonly suggestedName: string
  readonly parentStableId?: string
  /** `adopt-device` adds a device; `create-integration` sets an integration up. */
  readonly path: 'adopt-device' | 'create-integration'
  readonly lands: { readonly [key: string]: unknown }
  readonly selectable: boolean
  readonly blockedReason: string | null
  /** Parameter names the candidate cannot be adopted without. Never values. */
  readonly needsParams: readonly string[]
  readonly needsSecret: boolean
}

export interface CameraScanResult {
  readonly status: 'ok' | 'unavailable'
  readonly candidates?: readonly ScanCandidateView[]
  readonly providerErrors?: readonly ProviderScanError[]
  readonly truncated?: number
  readonly reason?: string
  readonly note?: string
}

function blockedReasonOf(verdict: CandidateVerdict): string | null {
  switch (verdict.kind) {
    case 'adoptable':
      return null
    case 'blocked':
      return verdict.reason
    case 'needs-secret':
      return `needs ${verdict.params.join(', ')}, one of them a secret: finish it in the admin UI (this tool takes no password)`
    case 'needs-params':
      return `needs ${verdict.params.join(', ')}: add it with configure_camera_adopt manual, or in the admin UI`
  }
}

async function landingOf(
  client: HubClient,
  cache: Map<string, Landing | null>,
  item: ScannedCandidate,
): Promise<Landing | null> {
  if (isSetupCandidate(item.candidate)) return { kind: 'new-instance', instanceKind: undefined }
  if (cache.has(item.addonId)) return cache.get(item.addonId) ?? null
  const landing = await resolveLanding(client, item.addonId, undefined)
  const value = landing.ok ? landing.value : null
  cache.set(item.addonId, value)
  return value
}

export async function configureCameraScan(
  ctx: McpContext,
): Promise<CameraScanResult | NoSessionResult | RefusedToolResult> {
  return withAdminHub(ctx, async ({ client }) => {
    const scan = await scanAll(client)
    if (!scan.ok) return { status: 'unavailable', reason: scan.reason }
    const capped = cap(scan.candidates, MAX_SCAN_CANDIDATES)
    const cache = new Map<string, Landing | null>()
    const views: ScanCandidateView[] = []
    const fieldsFor = fieldReader(client)
    for (const item of capped.items) {
      const verdict = judge(item.candidate, await fieldsFor(item))
      const landing = await landingOf(client, cache, item)
      const setup = isSetupCandidate(item.candidate)
      const secret = verdict.kind === 'needs-secret'
      views.push({
        candidateId: item.candidateId,
        provider: { addonId: item.addonId, label: item.label },
        stableId: item.candidate.stableId,
        type: item.candidate.type,
        suggestedName: item.candidate.suggestedName,
        ...(item.candidate.parentStableId !== undefined
          ? { parentStableId: item.candidate.parentStableId }
          : {}),
        path: setup ? 'create-integration' : 'adopt-device',
        lands:
          landing === null
            ? { unknown: 'the provider integrations could not be read' }
            : describeLanding(landing),
        selectable: item.candidate.selectable !== false && item.candidate.alreadyOnboarded !== true,
        blockedReason: blockedReasonOf(verdict),
        needsParams: item.candidate.needsParams ?? [],
        needsSecret: secret,
      })
    }
    return {
      status: 'ok',
      candidates: views,
      providerErrors: scan.providerErrors,
      truncated: capped.truncated,
      note: 'Add with configure_camera_adopt and the candidateIds. A candidate with blockedReason null can be adopted as it is.',
    }
  })
}

// ---------------------------------------------------------------------------
// configure_camera_adopt

export interface ManualAdoptArgs {
  readonly addonId: string
  readonly config: { readonly [key: string]: unknown }
}

export interface AdoptCameraArgs {
  readonly candidateIds?: readonly string[]
  readonly manual?: ManualAdoptArgs
  /** The integration to adopt into; needed only when the provider has several. */
  readonly integrationId?: string
}

export type AdoptStatus =
  | 'adopted'
  /** An integration candidate was set up: the integration exists, its devices are adopted next. */
  | 'integration-created'
  | 'failed'
  | 'not-found-after-adopt'
  | 'needs-secret'
  | 'needs-params'
  | 'blocked'
  | 'not-found'
  | 'ambiguous'

export interface AdoptItemResult {
  readonly candidateId: string
  readonly status: AdoptStatus
  readonly reason?: string
  readonly deviceId?: number
  readonly name?: string
  readonly integrationId?: string | null
  /** True only when the device or integration was found again after the write. */
  readonly verified: boolean
  /** The admin-UI page where the operator finishes a candidate that needs a secret. */
  readonly adminUi?: string | null
  readonly params?: readonly string[]
  /** Secrets the device still lacks: it exists but cannot connect until the operator types them. */
  readonly incompleteUntilSecretSet?: readonly SecretRequired[]
}

export interface AdoptCameraResult {
  /** Devices read back from the hub. */
  readonly adopted: number
  /** Integrations read back from the hub. */
  readonly integrationsCreated?: number
  readonly requested: number
  readonly results: readonly AdoptItemResult[]
}

interface PlannedItem {
  readonly candidateId: string
  readonly item: ScannedCandidate | null
  readonly verdict: CandidateVerdict | null
  readonly problem?: string
}

async function planItems(
  ids: readonly string[],
  scan: readonly ScannedCandidate[],
  fieldsFor: FieldsFor,
): Promise<readonly PlannedItem[]> {
  return Promise.all(
    ids.map(async (candidateId): Promise<PlannedItem> => {
      if (splitCandidateId(candidateId) === null) {
        return {
          candidateId,
          item: null,
          verdict: null,
          problem: 'not a candidate id; take the ids from configure_camera_scan',
        }
      }
      const item = scan.find((s) => s.candidateId === candidateId) ?? null
      if (item === null) {
        return {
          candidateId,
          item: null,
          verdict: null,
          problem: 'not in the hub scan any more; run configure_camera_scan again',
        }
      }
      return {
        candidateId,
        item,
        verdict: judge(item.candidate, await fieldsFor(item)),
      }
    }),
  )
}

function unactionable(plan: PlannedItem, link: string | null): AdoptItemResult | null {
  if (plan.item === null || plan.verdict === null) {
    return {
      candidateId: plan.candidateId,
      status: 'not-found',
      ...(plan.problem !== undefined ? { reason: plan.problem } : {}),
      verified: false,
    }
  }
  const v = plan.verdict
  if (v.kind === 'blocked') {
    return {
      candidateId: plan.candidateId,
      status: 'blocked',
      reason: v.reason,
      verified: false,
    }
  }
  if (v.kind === 'needs-secret') {
    return {
      candidateId: plan.candidateId,
      status: 'needs-secret',
      params: v.params,
      reason: `needs ${v.params.join(', ')}, one of them a secret; finish the whole form in the admin UI (this tool takes no password)`,
      adminUi: link,
      verified: false,
    }
  }
  if (v.kind === 'needs-params') {
    return {
      candidateId: plan.candidateId,
      status: 'needs-params',
      params: v.params,
      reason: `needs ${v.params.join(', ')}, which this tool cannot supply for a discovered candidate`,
      adminUi: link,
      verified: false,
    }
  }
  return null
}

async function adoptOne(
  client: HubClient,
  plan: PlannedItem,
  requested: string | undefined,
  providerName: (addonId: string) => string,
  made: Map<string, { id: string } | { reason: string }>,
): Promise<AdoptItemResult> {
  const item = plan.item
  if (item === null) throw new Error('adoptOne takes an actionable plan')
  const { addonId, candidate } = item
  const setup = isSetupCandidate(candidate)
  if (setup) {
    const values: { [key: string]: unknown } = {}
    for (const [k, v] of Object.entries(candidate.prefilledConfig)) {
      if (k !== SETUP_MARKER) values[k] = v
    }
    const resolved = await resolveInstanceKind(client, addonId)
    if (!resolved.ok) {
      return {
        candidateId: plan.candidateId,
        status: 'failed',
        reason: resolved.reason,
        verified: false,
      }
    }
    const kind = resolved.value ?? undefined
    const created = await createInstanceFor(client, addonId, {
      name: defaultInstanceName(item.label),
      kind,
      values,
      originStableId: candidate.stableId,
    })
    if (!created.ok) {
      return {
        candidateId: plan.candidateId,
        status: 'failed',
        reason: created.reason,
        verified: false,
      }
    }
    const seen = await integrationReadBack(client, addonId, created.id)
    return {
      candidateId: plan.candidateId,
      status: seen === 'present' ? 'integration-created' : 'not-found-after-adopt',
      integrationId: created.id,
      verified: seen === 'present',
      ...(seen === 'present'
        ? {}
        : {
            reason: 'the hub created the integration but it is not in its integration list',
          }),
    }
  }
  const landing = await resolveLanding(client, addonId, requested)
  if (!landing.ok) {
    return {
      candidateId: plan.candidateId,
      status: 'failed',
      reason: landing.reason,
      verified: false,
    }
  }
  if (landing.value.kind === 'choose') {
    return {
      candidateId: plan.candidateId,
      status: 'ambiguous',
      reason: landingProblem(landing.value) ?? '',
      verified: false,
    }
  }
  let integrationId: string | null = null
  if (landing.value.kind === 'instance') integrationId = landing.value.integrationId
  if (landing.value.kind === 'new-instance') {
    let entry = made.get(addonId)
    if (entry === undefined) {
      const created = await createInstanceFor(client, addonId, {
        name: defaultInstanceName(providerName(addonId)),
        kind: landing.value.instanceKind,
      })
      entry = created.ok ? { id: created.id } : { reason: created.reason }
      made.set(addonId, entry)
    }
    if ('reason' in entry) {
      return {
        candidateId: plan.candidateId,
        status: 'failed',
        reason: `the integration could not be created: ${entry.reason}`,
        verified: false,
      }
    }
    integrationId = entry.id
  }
  let raw: unknown
  try {
    raw = await client.call('POST', 'deviceManager.adoptDevice', {
      addonId,
      candidate,
      ...(integrationId !== null ? { integrationId } : {}),
    })
  } catch (err) {
    return {
      candidateId: plan.candidateId,
      status: 'failed',
      reason: reasonOf(err),
      integrationId,
      verified: false,
    }
  }
  const device = AdoptedDeviceShape.safeParse(raw)
  if (!device.success) {
    return {
      candidateId: plan.candidateId,
      status: 'failed',
      reason: 'the hub answered in an unexpected shape; check the Devices page before retrying',
      integrationId,
      verified: false,
    }
  }
  const seen = await deviceReadBack(client, addonId, device.data.id)
  if (seen === 'present') {
    return {
      candidateId: plan.candidateId,
      status: 'adopted',
      deviceId: device.data.id,
      name: device.data.name,
      integrationId,
      verified: true,
    }
  }
  return {
    candidateId: plan.candidateId,
    status: 'not-found-after-adopt',
    deviceId: device.data.id,
    name: device.data.name,
    integrationId,
    verified: false,
    reason:
      seen === 'absent'
        ? 'the hub answered the adopt but the device is not in its device list'
        : 'the hub answered the adopt but the device list could not be read back',
  }
}

function validateArgs(args: AdoptCameraArgs): string | null {
  const hasIds = args.candidateIds !== undefined && args.candidateIds.length > 0
  const hasManual = args.manual !== undefined
  if (hasIds === hasManual)
    return 'pass either candidateIds (from configure_camera_scan) or manual, not both and not neither'
  return null
}

export function adoptCameraSpec(client: HubClient): GatedToolSpec<AdoptCameraArgs> {
  return {
    tool: ADOPT_CAMERA_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const invalid = validateArgs(args)
      if (invalid !== null) return { confirmable: false, describe: { problems: [invalid] } }
      if (args.manual !== undefined) return manualDryRun(client, args.manual, args.integrationId)
      const ids = args.candidateIds ?? []
      const scan = await scanAll(client)
      if (!scan.ok) return { confirmable: false, describe: { problems: [scan.reason] } }
      const plans = await planItems(ids, scan.candidates, fieldReader(client))
      const skipped: AdoptItemResult[] = []
      const lands: { [candidateId: string]: unknown } = {}
      const willAdopt: string[] = []
      for (const plan of plans) {
        const link = plan.item === null ? null : await providerPage(client, plan.item.addonId)
        const skip = unactionable(plan, link)
        if (skip !== null || plan.item === null) {
          if (skip !== null) skipped.push(skip)
          continue
        }
        const landing = isSetupCandidate(plan.item.candidate)
          ? ({
              ok: true,
              value: { kind: 'new-instance', instanceKind: undefined },
            } as const)
          : await resolveLanding(client, plan.item.addonId, args.integrationId)
        if (landing.ok && landing.value.kind === 'choose') {
          skipped.push({
            candidateId: plan.candidateId,
            status: 'ambiguous',
            reason: landingProblem(landing.value) ?? '',
            verified: false,
          })
          continue
        }
        willAdopt.push(plan.candidateId)
        lands[plan.candidateId] = landing.ok
          ? describeLanding(landing.value)
          : { problem: landing.reason }
      }
      return {
        confirmable: willAdopt.length > 0,
        describe: {
          action: 'adopt cameras',
          willAdopt,
          lands,
          skipped,
          note: 'Each adopted device is read back from the hub before the answer calls it adopted.',
        },
      }
    },
    async execute(args): Promise<AdoptCameraResult> {
      if (args.manual !== undefined) return manualExecute(client, args.manual, args.integrationId)
      const ids = args.candidateIds ?? []
      const scan = await scanAll(client)
      if (!scan.ok) throw new Error(scan.reason)
      const plans = await planItems(ids, scan.candidates, fieldReader(client))
      const names = new Map(scan.candidates.map((c) => [c.addonId, c.label]))
      const made = new Map<string, { id: string } | { reason: string }>()
      const results: AdoptItemResult[] = []
      for (const plan of plans) {
        const link = plan.item === null ? null : await providerPage(client, plan.item.addonId)
        const skip = unactionable(plan, link)
        results.push(
          skip ??
            (await adoptOne(client, plan, args.integrationId, (a) => names.get(a) ?? a, made)),
        )
      }
      return {
        adopted: results.filter((r) => r.status === 'adopted').length,
        integrationsCreated: results.filter((r) => r.status === 'integration-created').length,
        requested: ids.length,
        results,
      }
    },
  }
}

function manualArgs(manual: ManualAdoptArgs, integrationId: string | undefined): AddCameraArgs {
  return {
    addonId: manual.addonId,
    config: manual.config,
    ...(integrationId !== undefined ? { integrationId } : {}),
  }
}

async function manualDryRun(
  client: HubClient,
  manual: ManualAdoptArgs,
  integrationId: string | undefined,
): Promise<DryRunOutcome> {
  const args = manualArgs(manual, integrationId)
  const plan = await planAdd(client, args)
  if (!plan.ok) return { confirmable: false, describe: { problems: plan.problems } }
  const landing = await resolveLanding(client, args.addonId, integrationId)
  if (!landing.ok) return { confirmable: false, describe: { problems: [landing.reason] } }
  const problem = landingProblem(landing.value)
  if (problem !== null) return { confirmable: false, describe: { problems: [problem] } }
  const link = await providerPage(client, args.addonId)
  return {
    confirmable: true,
    describe: {
      action: 'add camera by hand',
      provider: args.addonId,
      lands: describeLanding(landing.value),
      config: plan.safe,
      incompleteUntilSecretSet: plan.secretNeeds.map((f) => secretRequired(f, link)),
    },
  }
}

async function manualExecute(
  client: HubClient,
  manual: ManualAdoptArgs,
  integrationId: string | undefined,
): Promise<AdoptCameraResult> {
  const args = manualArgs(manual, integrationId)
  const candidateId = `manual${ID_SEPARATOR}${manual.addonId}`
  const plan = await planAdd(client, args)
  if (!plan.ok) throw new Error(plan.problems.join('; '))
  const landing = await resolveLanding(client, args.addonId, integrationId)
  if (!landing.ok) {
    return {
      adopted: 0,
      requested: 1,
      results: [
        {
          candidateId,
          status: 'failed',
          reason: landing.reason,
          verified: false,
        },
      ],
    }
  }
  const out = await manualAdd(client, args, plan.providerName, plan.safe, landing.value)
  const link = await providerPage(client, args.addonId)
  const needs = plan.secretNeeds.map((f) => secretRequired(f, link))
  const status: AdoptStatus = out.created
    ? 'adopted'
    : out.deviceId !== undefined
      ? 'not-found-after-adopt'
      : 'failed'
  return {
    adopted: out.created ? 1 : 0,
    requested: 1,
    results: [
      {
        candidateId,
        status,
        ...(out.deviceId !== undefined ? { deviceId: out.deviceId } : {}),
        ...(out.name !== undefined ? { name: out.name } : {}),
        integrationId: out.integrationId,
        verified: out.verified,
        ...(out.error !== undefined ? { reason: out.error } : {}),
        ...(needs.length > 0 ? { adminUi: link, incompleteUntilSecretSet: needs } : {}),
      },
    ],
  }
}

export async function adoptCameras(
  ctx: McpContext,
  args: AdoptCameraArgs,
  confirmToken: string | undefined,
): Promise<GatedResult | NoSessionResult> {
  return runGatedAdmin(ctx, (client) => adoptCameraSpec(client), args, confirmToken)
}

// ---------------------------------------------------------------------------

export function registerCameraAdoptTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    SCAN_CAMERA_TOOL,
    'Scan the network through EVERY discovery-capable camera provider (the admin UI "scan network") and list each candidate: its provider, `candidateId`, where it would land (an existing integration, a new one, or a choice), `selectable`, `blockedReason`, and `needsParams` (parameter names only; `needsSecret` when one is a secret). Changes nothing on the hub. Pass the candidateIds to configure_camera_adopt. Needs an admin `dominevo login`.',
    {},
    async (): Promise<ToolTextResult> => text(await configureCameraScan(ctx)),
  )

  server.tool(
    ADOPT_CAMERA_TOOL,
    'Add cameras: `candidateIds` from configure_camera_scan (a discovered device is adopted, an integration candidate is set up), or `manual` {addonId, config} for a camera typed by hand. Each lands in its provider\'s integration (created when the provider has none; `integrationId` picks one when it has several). Two steps: call without confirm_token for a preview and a one-shot token, then again with the SAME arguments and that token. The answer lists every candidate as adopted (a device) / integration-created (an integration) / failed (with the hub\'s reason) / not-found-after-adopt; "adopted" is said only for a device read back from the hub. No password is accepted: a candidate that needs one is `needs-secret` with the admin-UI page.',
    {
      candidateIds: z.array(z.string().min(1)).min(1).max(50).optional(),
      manual: z
        .object({
          addonId: z.string().min(1),
          config: z.record(z.string(), z.unknown()),
        })
        .optional(),
      integrationId: z.string().min(1).optional(),
      confirm_token: z.string().optional(),
    },
    async ({ candidateIds, manual, integrationId, confirm_token }): Promise<ToolTextResult> =>
      text(
        await adoptCameras(
          ctx,
          {
            ...(candidateIds !== undefined ? { candidateIds } : {}),
            ...(manual !== undefined ? { manual } : {}),
            ...(integrationId !== undefined ? { integrationId } : {}),
          },
          confirm_token,
        ),
      ),
  )
}
