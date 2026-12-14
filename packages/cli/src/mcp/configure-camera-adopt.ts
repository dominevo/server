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
 * nothing is called adopted that was not read back.
 *
 * A camera password never enters a tool argument (D1143, D1179): the batch names `secretDrops`, local
 * files the user pasted into (`configure_secret_request` kind `device-creation`). Inside `execute` each
 * drop is read into a local, merged into the candidate's `prefilledConfig` exactly as the admin UI does,
 * and sent in the body of the one write; the value is in no result, no audit record and no error text.
 * After the batch the drops are destroyed and the hub's device list is counted again.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  runGated,
  type DryRunOutcome,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
  type HubConnection,
} from '@dominevo/develop'
import { z } from 'zod'
import type { McpContext, ToolTextResult } from './context.js'
import {
  createInstanceFor,
  defaultInstanceName,
  deviceReadBack,
  integrationReadBack,
  readDeviceIds,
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
  consumeDrops,
  readDrop,
  rejectionReason,
  resolveDrops,
  type CreationDrop,
  type DropRef,
  type DropsResolved,
} from './configure-secret-drop.js'
import {
  formFields,
  looksLikeCredentialName,
  secretRequired,
  splitConfig,
  type FormField,
  type SecretRequired,
  withAdminHub,
  type RefusedToolResult,
} from './configure-support.js'
import { cap, noSessionResult, readQuery, reasonOf, type NoSessionResult } from './ops-hub.js'
import type { DeviceCreationSecretTarget, DropRead, SecretDrop } from './secret-drop.js'
import { text } from './tool-result.js'

export const SCAN_CAMERA_TOOL = 'configure_camera_scan'
export const ADOPT_CAMERA_TOOL = 'configure_camera_adopt'

const MAX_SCAN_CANDIDATES = 200
const SETUP_MARKER = 'setupIntegration'
const ID_SEPARATOR = '::'
const MULTI_LENS_HINT =
  'This device may have several lenses: after adopting, each lens may become its own camera.'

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
  multiLens: z.boolean().optional(),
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

export interface ScannedCandidate {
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

export function isSetupCandidate(c: ScanCandidate): boolean {
  return c.setupIntegration === true || c.prefilledConfig[SETUP_MARKER] === true
}

/** One candidate of a fresh hub scan, by id. */
export async function scanCandidate(
  client: HubClient,
  candidateId: string,
): Promise<
  | { readonly ok: true; readonly item: ScannedCandidate }
  | { readonly ok: false; readonly reason: string }
> {
  const scan = await scanAll(client)
  if (!scan.ok) return scan
  const item = scan.candidates.find((c) => c.candidateId === candidateId)
  return item === undefined
    ? {
        ok: false,
        reason: 'not in the hub scan; run configure_camera_scan again',
      }
    : { ok: true, item }
}

export type CandidateVerdict =
  | { readonly kind: 'adoptable' }
  | { readonly kind: 'blocked'; readonly reason: string }
  /** `params` is what the candidate still needs after the batch's `params` and drops. */
  | { readonly kind: 'needs-secret'; readonly params: readonly string[] }
  | { readonly kind: 'needs-params'; readonly params: readonly string[] }

/** A parameter name that reads as a credential, a key or a pairing code: the fallback only. */
const SECRET_PARAM = /key|code|pin$|psk|pairing|otp/i

function isSecretParam(name: string, fields: readonly FormField[] | null): boolean {
  const field = fields?.find((f) => f.key === name)
  if (field !== undefined) return field.secret
  return looksLikeCredentialName(name) || SECRET_PARAM.test(name)
}

const NOTHING_SUPPLIED: ReadonlySet<string> = new Set()

/**
 * What this tool can do with a candidate. `fields` is the provider's creation form; `supplied` the
 * parameter names the batch fills (a non-secret `params` key, or a secret drop): those no longer count
 * as missing.
 */
export function judge(
  c: ScanCandidate,
  fields: readonly FormField[] | null,
  supplied: ReadonlySet<string> = NOTHING_SUPPLIED,
): CandidateVerdict {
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
  const needs = (c.needsParams ?? []).filter((n) => !supplied.has(n))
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
  /** Present only when true: the device may carry several lenses. */
  readonly multiLens?: true
  readonly multiLensHint?: string
}

export interface CameraScanResult {
  readonly status: 'ok' | 'unavailable'
  readonly candidates?: readonly ScanCandidateView[]
  readonly providerErrors?: readonly ProviderScanError[]
  readonly truncated?: number
  readonly reason?: string
  readonly note?: string
}

const SECRET_HOW =
  'ask for it with configure_secret_request kind="device-creation" (addonId = the provider, field = the password field) and pass the dropId as secretDrops to configure_camera_adopt, or finish it in the admin UI. The password never goes in a tool argument'

function blockedReasonOf(verdict: CandidateVerdict): string | null {
  switch (verdict.kind) {
    case 'adoptable':
      return null
    case 'blocked':
      return verdict.reason
    case 'needs-secret':
      return `needs ${verdict.params.join(', ')}, one of them a secret: ${SECRET_HOW}`
    case 'needs-params':
      return `needs ${verdict.params.join(', ')}: pass it as params to configure_camera_adopt, or finish it in the admin UI`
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
        ...(item.candidate.multiLens === true
          ? { multiLens: true as const, multiLensHint: MULTI_LENS_HINT }
          : {}),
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
  /** Non-secret form values for the whole batch; a secret key is refused (it goes through `secretDrops`). */
  readonly params?: { readonly [key: string]: unknown }
  /** Local drop files holding the secret form values; each may be scoped to some of the candidates. */
  readonly secretDrops?: readonly DropRef[]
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
  /**
   * Devices the hub lists after the batch that it did not list before (a multi-lens camera is a container
   * plus one device per lens). Absent when a device list could not be read.
   */
  readonly created?: number
  /** True when the hub acknowledged more devices than the list gained: check the Devices page. */
  readonly countMismatch?: true
  readonly results: readonly AdoptItemResult[]
}

/** A refusal of the batch itself, with words that cannot contain a secret. */
class DropBatchError extends Error {}

/** What the creation drops of a batch need from the process: resolve, read, destroy. */
export interface DropDoor {
  resolve(refs: readonly DropRef[]): Promise<DropsResolved>
  read(drop: SecretDrop): Promise<DropRead>
  consume(ids: readonly string[]): Promise<void>
}

export function dropDoor(ctx: McpContext, connection: HubConnection): DropDoor {
  return {
    resolve: (refs) => resolveDrops(ctx, connection, refs),
    read: (drop) => readDrop(ctx, drop),
    consume: (ids) => consumeDrops(ctx, ids),
  }
}

const CAMERA_TYPE = 'camera'

function creationTarget(drop: SecretDrop): DeviceCreationSecretTarget | null {
  return drop.target.kind === 'device-creation' ? drop.target : null
}

/** The drops that fill a candidate: its provider, its device type, and its scope (absent = every fitting one). */
function fillsOf(
  candidateId: string,
  addonId: string,
  type: string,
  drops: readonly CreationDrop[],
): readonly CreationDrop[] {
  return drops.filter((d) => {
    const target = creationTarget(d.drop)
    if (target === null || target.addonId !== addonId || target.deviceType !== type) return false
    return d.ref.candidateIds === undefined || d.ref.candidateIds.includes(candidateId)
  })
}

interface BatchInputs {
  readonly params: { readonly [key: string]: unknown }
  readonly drops: readonly CreationDrop[]
}

interface PlannedItem {
  readonly candidateId: string
  readonly item: ScannedCandidate | null
  readonly verdict: CandidateVerdict | null
  readonly problem?: string
  /** The non-secret `params` this candidate's form takes. */
  readonly extra: { readonly [key: string]: unknown }
  /** The effective non-secret config the camera is added with: where a password goes. */
  readonly sendsTo: { readonly [key: string]: unknown }
  /** The drops that fill this candidate. */
  readonly fills: readonly CreationDrop[]
  readonly secretParamKeys: readonly string[]
  readonly unknownParamKeys: readonly string[]
  readonly problems: readonly string[]
}

const NO_INPUTS: BatchInputs = { params: {}, drops: [] }

/**
 * The keys of `params` a scanned candidate already carries in its own prefilled config (its address
 * above all). A drop goes only to the address the scan found, so those keys are never overridable (D1179).
 */
export function overriddenKeys(
  prefilled: { readonly [key: string]: unknown },
  params: { readonly [key: string]: unknown },
): readonly string[] {
  return Object.keys(params).filter((k) => Object.hasOwn(prefilled, k))
}

/** A key that touches transport security is never settable, even where it reads like an enable switch. */
const TRANSPORT_SECURITY = /https|tls|ssl|selfsigned|verify|transport/
const COSMETIC_KEYS: ReadonlySet<string> = new Set([
  'name',
  'displayname',
  'username',
  'user',
  'channel',
  'channelid',
  'channelnum',
  'enabled',
])
/** A poll or interval cadence; an `enable*` switch is NOT a prefix — it can turn on a cloud or relay path. */
const COSMETIC_PREFIXES: readonly string[] = ['poll', 'interval']
/** A cadence key that names an address is still routing. */
const ADDRESS_WORD = /url|uri|host|addr|port|path|endpoint|server/

/**
 * The ONLY keys a scanned candidate's `params` may set: a name, the login name, the channel, `enabled` and
 * a polling cadence that names no address. Everything else (an address, a port, a UID, a region, a
 * callback, an https or self-signed switch, whatever a provider adds next) decides where the password goes
 * or how it travels, so an allow-list, never a list of names (D1179). The key is normalised: lowercase,
 * punctuation stripped.
 */
export function isCandidateSettableParam(key: string): boolean {
  const name = key.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (TRANSPORT_SECURITY.test(name)) return false
  if (COSMETIC_KEYS.has(name)) return true
  return COSMETIC_PREFIXES.some((p) => name.startsWith(p)) && !ADDRESS_WORD.test(name)
}

/** The keys of `params` a candidate may not carry: a prefilled one, or anything off the allow-list. Secrets are reported elsewhere. */
export function refusedParamKeys(
  fields: readonly FormField[],
  prefilled: { readonly [key: string]: unknown },
  params: { readonly [key: string]: unknown },
): readonly string[] {
  const overridden = new Set(overriddenKeys(prefilled, params))
  return Object.keys(params).filter(
    (k) => !isSecretParam(k, fields) && (overridden.has(k) || !isCandidateSettableParam(k)),
  )
}

export function overrideReason(keys: readonly string[]): string {
  return `params ${keys.join(', ')} are refused for a scanned camera: a candidate keeps the values the scan gave it and takes only a name, the login name, the channel, enabled and a polling cadence, so a password can only go where the scan pointed. Add the camera with manual to use another address or setting; the operator confirms the address there.`
}

async function planItems(
  ids: readonly string[],
  scan: readonly ScannedCandidate[],
  fieldsFor: FieldsFor,
  batch: BatchInputs = NO_INPUTS,
): Promise<readonly PlannedItem[]> {
  return Promise.all(
    ids.map(async (candidateId): Promise<PlannedItem> => {
      const bare = {
        candidateId,
        item: null,
        verdict: null,
        extra: {},
        sendsTo: {},
        fills: [],
        secretParamKeys: [],
        unknownParamKeys: [],
        problems: [],
      } as const
      if (splitCandidateId(candidateId) === null) {
        return {
          ...bare,
          problem: 'not a candidate id; take the ids from configure_camera_scan',
        }
      }
      const item = scan.find((s) => s.candidateId === candidateId) ?? null
      if (item === null) {
        return {
          ...bare,
          problem: 'not in the hub scan any more; run configure_camera_scan again',
        }
      }
      const fields = await fieldsFor(item)
      const setup = isSetupCandidate(item.candidate)
      const fills = setup
        ? []
        : fillsOf(candidateId, item.addonId, item.candidate.type, batch.drops)
      const split = splitConfig(fields ?? [], batch.params)
      const extra = setup ? {} : split.safe
      const problems: string[] = []
      const replaced = setup
        ? []
        : refusedParamKeys(fields ?? [], item.candidate.prefilledConfig, batch.params)
      if (replaced.length > 0) problems.push(`${candidateId}: ${overrideReason(replaced)}`)
      const seen = new Set<string>()
      for (const fill of fills) {
        if (seen.has(fill.drop.field)) {
          problems.push(`${candidateId} is filled twice for "${fill.drop.field}" by two drops`)
        }
        seen.add(fill.drop.field)
      }
      const supplied = new Set([...Object.keys(extra), ...seen])
      return {
        ...bare,
        item,
        verdict: judge(item.candidate, fields, supplied),
        extra,
        sendsTo: Object.fromEntries(
          Object.entries({
            ...item.candidate.prefilledConfig,
            ...extra,
          }).filter(([k]) => !isSecretParam(k, fields)),
        ),
        fills,
        secretParamKeys: split.suppliedSecretKeys,
        unknownParamKeys: split.unknownKeys,
        problems,
      }
    }),
  )
}

/** Problems of the batch's `params` and drops as a whole; none of them carries a value. */
function batchProblems(plans: readonly PlannedItem[], params: { readonly [key: string]: unknown }) {
  const problems = plans.flatMap((p) => p.problems)
  const secretKeys = [...new Set(plans.flatMap((p) => p.secretParamKeys))]
  if (secretKeys.length > 0) {
    problems.push(
      `secret field(s) ${secretKeys.join(', ')} were passed as params and were NOT used: a password never goes in a tool argument. Ask for it with configure_secret_request kind="device-creation" and pass the dropId as secretDrops.`,
    )
  }
  const seen = plans.filter((p) => p.item !== null)
  const unknown = Object.keys(params).filter(
    (k) =>
      !secretKeys.includes(k) &&
      seen.length > 0 &&
      seen.every((p) => p.unknownParamKeys.includes(k)),
  )
  if (unknown.length > 0) {
    problems.push(
      `params not in the creation form of any selected candidate: ${unknown.join(', ')}`,
    )
  }
  return problems
}

/** The non-secret values of the batch's `params`, as the operator confirms them. */
function shownParams(
  plans: readonly PlannedItem[],
  params: { readonly [key: string]: unknown },
): { readonly [key: string]: unknown } {
  const secretKeys = new Set(plans.flatMap((p) => p.secretParamKeys))
  return Object.fromEntries(Object.entries(params).filter(([k]) => !secretKeys.has(k)))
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
      reason: `needs ${v.params.join(', ')}, one of them a secret: ${SECRET_HOW}`,
      adminUi: link,
      verified: false,
    }
  }
  if (v.kind === 'needs-params') {
    return {
      candidateId: plan.candidateId,
      status: 'needs-params',
      params: v.params,
      reason: `needs ${v.params.join(', ')}: pass them as params, or finish them in the admin UI`,
      adminUi: link,
      verified: false,
    }
  }
  return null
}

interface SecretValues {
  readonly [field: string]: string
}

async function adoptOne(
  client: HubClient,
  plan: PlannedItem,
  requested: string | undefined,
  providerName: (addonId: string) => string,
  made: Map<string, { id: string } | { reason: string }>,
  secretValues: SecretValues,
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
  const carriesSecret = Object.keys(secretValues).length > 0
  const body =
    carriesSecret || Object.keys(plan.extra).length > 0
      ? {
          ...candidate,
          prefilledConfig: {
            ...candidate.prefilledConfig,
            ...plan.extra,
            ...secretValues,
          },
        }
      : candidate
  let raw: unknown
  try {
    raw = await client.call('POST', 'deviceManager.adoptDevice', {
      addonId,
      candidate: body,
      ...(integrationId !== null ? { integrationId } : {}),
    })
  } catch (err) {
    return {
      candidateId: plan.candidateId,
      status: 'failed',
      // The hub's own message can repeat the request body, password included.
      reason: carriesSecret ? rejectionReason(err) : reasonOf(err),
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

type DropsLoad =
  | { readonly ok: true; readonly drops: readonly CreationDrop[] }
  | { readonly ok: false; readonly reason: string }

async function loadDrops(door: DropDoor, refs: readonly DropRef[]): Promise<DropsLoad> {
  if (refs.length === 0) return { ok: true, drops: [] }
  const ids = refs.map((r) => r.dropId)
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'a drop is named twice' }
  return door.resolve(refs)
}

/** The state of each drop file, said without the value. */
async function dropStates(
  door: DropDoor,
  drops: readonly CreationDrop[],
): Promise<ReadonlyMap<string, { readonly state: DropRead['state']; readonly reason?: string }>> {
  const out = new Map<string, { readonly state: DropRead['state']; readonly reason?: string }>()
  for (const { drop } of drops) {
    const read = await door.read(drop)
    out.set(
      drop.id,
      read.state === 'unreadable'
        ? { state: read.state, reason: read.reason }
        : { state: read.state },
    )
  }
  return out
}

/** Each drop's value, read into a local map; a drop that is not filled any more refuses the whole batch. */
async function dropValues(
  door: DropDoor,
  drops: readonly CreationDrop[],
): Promise<ReadonlyMap<string, string>> {
  const values = new Map<string, string>()
  for (const { drop } of drops) {
    const read = await door.read(drop)
    if (read.state !== 'filled') {
      throw new DropBatchError(
        `secret drop for "${drop.field}" is ${read.state}; nothing was written. Preview again.`,
      )
    }
    values.set(drop.id, read.value)
  }
  return values
}

function secretValuesOf(
  fills: readonly CreationDrop[],
  values: ReadonlyMap<string, string>,
): SecretValues {
  const out: { [field: string]: string } = {}
  for (const { drop } of fills) {
    const value = values.get(drop.id)
    if (value !== undefined) out[drop.field] = value
  }
  return out
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'the batch failed'
}

/** What a batch that stopped midway had already added: ids and names, never a secret. */
function adoptedNote(results: readonly AdoptItemResult[]): string {
  const done = results.filter((r) => r.deviceId !== undefined)
  if (done.length === 0) return ''
  return `. Already adopted before the failure: ${done.map((r) => `${r.deviceId} (${r.name ?? r.candidateId})`).join(', ')}`
}

function notConfirmable(problems: readonly string[]): DryRunOutcome {
  return { confirmable: false, describe: { problems } }
}

/** Device ids per provider before a batch; `null` when any list could not be read. */
async function deviceIdsByProvider(
  client: HubClient,
  addonIds: readonly string[],
): Promise<ReadonlyMap<string, ReadonlySet<number>> | null> {
  const out = new Map<string, ReadonlySet<number>>()
  for (const addonId of addonIds) {
    const read = await readDeviceIds(client, addonId)
    if (!read.ok) return null
    out.set(addonId, read.value)
  }
  return out
}

function gained(
  before: ReadonlyMap<string, ReadonlySet<number>> | null,
  after: ReadonlyMap<string, ReadonlySet<number>> | null,
): number | undefined {
  if (before === null || after === null) return undefined
  let total = 0
  for (const [addonId, now] of after) {
    const was = before.get(addonId) ?? new Set<number>()
    for (const id of now) if (!was.has(id)) total += 1
  }
  return total
}

export function adoptCameraSpec(client: HubClient, door: DropDoor): GatedToolSpec<AdoptCameraArgs> {
  return {
    tool: ADOPT_CAMERA_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const invalid = validateArgs(args)
      if (invalid !== null) return notConfirmable([invalid])
      const loaded = await loadDrops(door, args.secretDrops ?? [])
      if (!loaded.ok) return notConfirmable([loaded.reason])
      if (args.manual !== undefined) return manualDryRun(client, door, loaded.drops, args)
      const params = args.params ?? {}
      const ids = args.candidateIds ?? []
      const scan = await scanAll(client)
      if (!scan.ok) return notConfirmable([scan.reason])
      const plans = await planItems(ids, scan.candidates, fieldReader(client), {
        params,
        drops: loaded.drops,
      })
      const problems = [...batchProblems(plans, params)]
      const skipped: AdoptItemResult[] = []
      const lands: { [candidateId: string]: unknown } = {}
      const sendsTo: { [candidateId: string]: unknown } = {}
      const secrets: { [candidateId: string]: { [field: string]: string } } = {}
      const willAdopt: string[] = []
      const states = await dropStates(door, loaded.drops)
      const used = new Set<string>()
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
        sendsTo[plan.candidateId] = plan.sendsTo
        lands[plan.candidateId] = landing.ok
          ? describeLanding(landing.value)
          : { problem: landing.reason }
        if (plan.fills.length > 0) {
          secrets[plan.candidateId] = Object.fromEntries(
            plan.fills.map((f) => [f.drop.field, states.get(f.drop.id)?.state ?? 'unreadable']),
          )
          for (const f of plan.fills) used.add(f.drop.id)
        }
      }
      const dropViews = loaded.drops.map(({ drop }) => ({
        dropId: drop.id,
        field: drop.field,
        ...(states.get(drop.id) ?? { state: 'unreadable' }),
        appliesTo: plans
          .filter(
            (p) => willAdopt.includes(p.candidateId) && p.fills.some((f) => f.drop.id === drop.id),
          )
          .map((p) => p.candidateId),
      }))
      for (const view of dropViews) {
        if (view.state !== 'filled') {
          problems.push(
            `the drop for "${view.field}" is ${view.state}: paste the value in its file and save, then preview again`,
          )
        } else if (!used.has(view.dropId)) {
          problems.push(`the drop for "${view.field}" fills none of the cameras that will be added`)
        }
      }
      return {
        confirmable: willAdopt.length > 0 && problems.length === 0,
        describe: {
          action: 'adopt cameras',
          willAdopt,
          expectedDevices: willAdopt.length,
          lands,
          sendsTo,
          ...(loaded.drops.length > 0 ? { secrets, drops: dropViews } : {}),
          ...(Object.keys(params).length > 0 ? { params: shownParams(plans, params) } : {}),
          skipped,
          ...(problems.length > 0 ? { problems } : {}),
          note: 'Each adopted device is read back from the hub before the answer calls it adopted; the answer also counts the devices the hub gained (a multi-lens camera is a container plus its lenses). A secret drop is destroyed once the batch ran.',
        },
      }
    },
    async execute(args): Promise<AdoptCameraResult> {
      const refs = args.secretDrops ?? []
      const results: AdoptItemResult[] = []
      try {
        const loaded = await loadDrops(door, refs)
        if (!loaded.ok) throw new DropBatchError(loaded.reason)
        if (args.manual !== undefined) return await manualExecute(client, door, loaded.drops, args)
        const params = args.params ?? {}
        const ids = args.candidateIds ?? []
        const scan = await scanAll(client)
        if (!scan.ok) throw new Error(scan.reason)
        const plans = await planItems(ids, scan.candidates, fieldReader(client), {
          params,
          drops: loaded.drops,
        })
        const problems = batchProblems(plans, params)
        if (problems.length > 0) throw new DropBatchError(problems.join('; '))
        const values = await dropValues(door, loaded.drops)
        const names = new Map(scan.candidates.map((c) => [c.addonId, c.label]))
        const made = new Map<string, { id: string } | { reason: string }>()
        const providers = [
          ...new Set(
            plans.flatMap((p) =>
              p.item !== null &&
              !isSetupCandidate(p.item.candidate) &&
              unactionable(p, null) === null
                ? [p.item.addonId]
                : [],
            ),
          ),
        ]
        const before = await deviceIdsByProvider(client, providers)
        for (const plan of plans) {
          const link = plan.item === null ? null : await providerPage(client, plan.item.addonId)
          const skip = unactionable(plan, link)
          results.push(
            skip ??
              (await adoptOne(
                client,
                plan,
                args.integrationId,
                (a) => names.get(a) ?? a,
                made,
                secretValuesOf(plan.fills, values),
              )),
          )
        }
        const after = providers.length > 0 ? await deviceIdsByProvider(client, providers) : null
        const created = gained(before, after)
        const acknowledged = results.filter((r) => r.deviceId !== undefined).length
        return {
          adopted: results.filter((r) => r.status === 'adopted').length,
          integrationsCreated: results.filter((r) => r.status === 'integration-created').length,
          requested: ids.length,
          ...(created !== undefined ? { created } : {}),
          ...(created !== undefined && created < acknowledged
            ? { countMismatch: true as const }
            : {}),
          results,
        }
      } catch (err) {
        const done = adoptedNote(results)
        if (err instanceof DropBatchError)
          throw done === '' ? err : new DropBatchError(`${err.message}${done}`)
        if (refs.length === 0 && done === '') throw err
        // The thrown message may repeat a request that carried a secret.
        throw new DropBatchError(
          `${refs.length === 0 ? messageOf(err) : rejectionReason(err)}${done}`,
        )
      } finally {
        // Every referenced drop goes, also when loading one of them failed.
        await door.consume(refs.map((r) => r.dropId))
      }
    },
  }
}

function manualArgs(
  manual: ManualAdoptArgs,
  integrationId: string | undefined,
  params: { readonly [key: string]: unknown },
): AddCameraArgs {
  return {
    addonId: manual.addonId,
    config: { ...manual.config, ...params },
    ...(integrationId !== undefined ? { integrationId } : {}),
  }
}

function manualId(manual: ManualAdoptArgs): string {
  return `manual${ID_SEPARATOR}${manual.addonId}`
}

async function manualDryRun(
  client: HubClient,
  door: DropDoor,
  drops: readonly CreationDrop[],
  adopt: AdoptCameraArgs,
): Promise<DryRunOutcome> {
  const manual = adopt.manual
  if (manual === undefined) return notConfirmable(['manual is missing'])
  const args = manualArgs(manual, adopt.integrationId, adopt.params ?? {})
  const plan = await planAdd(client, args)
  if (!plan.ok) return notConfirmable(plan.problems)
  const landing = await resolveLanding(client, args.addonId, adopt.integrationId)
  if (!landing.ok) return notConfirmable([landing.reason])
  const problem = landingProblem(landing.value)
  if (problem !== null) return notConfirmable([problem])
  const fills = fillsOf(manualId(manual), args.addonId, CAMERA_TYPE, drops)
  const states = await dropStates(door, drops)
  const problems: string[] = []
  for (const { drop } of drops) {
    const state = states.get(drop.id)?.state ?? 'unreadable'
    if (!fills.some((f) => f.drop.id === drop.id)) {
      problems.push(`the drop for "${drop.field}" does not fit this camera (provider or scope)`)
    } else if (state !== 'filled') {
      problems.push(
        `the drop for "${drop.field}" is ${state}: paste the value in its file and save, then preview again`,
      )
    }
  }
  const link = await providerPage(client, args.addonId)
  const filled = new Set(fills.map((f) => f.drop.field))
  return {
    confirmable: problems.length === 0,
    describe: {
      action: 'add camera by hand',
      provider: args.addonId,
      lands: describeLanding(landing.value),
      config: plan.safe,
      ...(drops.length > 0
        ? {
            secrets: Object.fromEntries(
              fills.map((f) => [f.drop.field, states.get(f.drop.id)?.state ?? 'unreadable']),
            ),
          }
        : {}),
      incompleteUntilSecretSet: plan.secretNeeds
        .filter((f) => !filled.has(f.key))
        .map((f) => secretRequired(f, link)),
      ...(problems.length > 0 ? { problems } : {}),
    },
  }
}

async function manualExecute(
  client: HubClient,
  door: DropDoor,
  drops: readonly CreationDrop[],
  adopt: AdoptCameraArgs,
): Promise<AdoptCameraResult> {
  const manual = adopt.manual
  if (manual === undefined) throw new Error('manual is missing')
  const args = manualArgs(manual, adopt.integrationId, adopt.params ?? {})
  const candidateId = manualId(manual)
  const plan = await planAdd(client, args)
  if (!plan.ok) throw new Error(plan.problems.join('; '))
  const landing = await resolveLanding(client, args.addonId, adopt.integrationId)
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
  const fills = fillsOf(candidateId, args.addonId, CAMERA_TYPE, drops)
  const secretValues = secretValuesOf(fills, await dropValues(door, drops))
  const out = await manualAdd(
    client,
    args,
    plan.providerName,
    plan.safe,
    landing.value,
    secretValues,
  )
  const link = await providerPage(client, args.addonId)
  const filled = new Set(fills.map((f) => f.drop.field))
  const needs = plan.secretNeeds
    .filter((f) => !filled.has(f.key))
    .map((f) => secretRequired(f, link))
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
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  const { connection } = outcome
  if (connection.tier !== 'admin') {
    return {
      status: 'refused',
      reason: connection.adminHint ?? 'this credential is not admin-scoped',
    }
  }
  return runGated(
    ctx.gate,
    adoptCameraSpec(connection.client, dropDoor(ctx, connection)),
    args,
    confirmToken,
  )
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
    'Add cameras: `candidateIds` from configure_camera_scan (a discovered device is adopted, an integration candidate is set up), or `manual` {addonId, config} for a camera typed by hand. Each lands in its provider\'s integration (created when the provider has none; `integrationId` picks one when it has several). Two steps: call without confirm_token for a preview and ONE one-shot token for the whole batch, then again with the SAME arguments and that token. The answer lists every candidate as adopted (a device) / integration-created (an integration) / failed / not-found-after-adopt, and `created` counts the devices the hub gained (a multi-lens camera is a container plus its lenses; `countMismatch` when fewer appeared than were acknowledged). `params` carries non-secret form values for every candidate. A camera PASSWORD is never an argument: ask for it with configure_secret_request kind="device-creation" (addonId = the provider, field = its password field), then name the returned dropId in `secretDrops` (optionally scoped to some `candidateIds`, so one batch can carry several passwords). The preview says whether each drop is filled, never what it holds; the drop is destroyed once the batch ran. Over a non-https hub the drop is refused. A candidate that needs a secret nobody supplied is `needs-secret`.',
    {
      candidateIds: z.array(z.string().min(1)).min(1).max(50).optional(),
      manual: z
        .object({
          addonId: z.string().min(1),
          config: z.record(z.string(), z.unknown()),
        })
        .optional(),
      integrationId: z.string().min(1).optional(),
      params: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'Non-secret creation-form values applied to every candidate whose form has the key.',
        ),
      secretDrops: z
        .array(
          z.object({
            dropId: z.string().min(1),
            candidateIds: z
              .array(z.string().min(1))
              .min(1)
              .optional()
              .describe('The candidates this drop fills; absent means every fitting one.'),
          }),
        )
        .max(10)
        .optional()
        .describe('Drops from configure_secret_request kind="device-creation"; ids, never values.'),
      confirm_token: z.string().optional(),
    },
    async ({
      candidateIds,
      manual,
      integrationId,
      params,
      secretDrops,
      confirm_token,
    }): Promise<ToolTextResult> =>
      text(
        await adoptCameras(
          ctx,
          {
            ...(candidateIds !== undefined ? { candidateIds } : {}),
            ...(manual !== undefined ? { manual } : {}),
            ...(integrationId !== undefined ? { integrationId } : {}),
            ...(params !== undefined ? { params } : {}),
            ...(secretDrops !== undefined
              ? {
                  secretDrops: secretDrops.map((d) => ({
                    dropId: d.dropId,
                    ...(d.candidateIds !== undefined ? { candidateIds: d.candidateIds } : {}),
                  })),
                }
              : {}),
          },
          confirm_token,
        ),
      ),
  )
}
