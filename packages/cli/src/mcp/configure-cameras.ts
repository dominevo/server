/**
 * `configure` tools for adding a camera (board #274, camera providers).
 *
 * Same API the admin UI's "add camera" flow uses: `addons.list` and
 * `addons.searchAvailable` for the providers, `deviceManager.discoveryProviders`
 * / `discoverProvider` for discovery, `getCreationSchema` for the form and
 * `createDevice` to create. The fields come from the provider's own creation
 * schema; a secret field (a camera password) is never a tool argument and the
 * tool answers `secret-required` with the admin-UI link (`configure-support.ts`).
 *
 * A manifest declares no brand or model list, so what a provider "covers" is
 * matched on its name, description and keywords. A brand nothing matches is
 * `unsupported`, with a pointer to the support tools — never a guess.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  type DryRunOutcome,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
} from '@dominevo/develop'
import { devicePath } from '@dominevo/types'
import { text } from './tool-result.js'
import { z } from 'zod'
import type { McpContext, ToolTextResult } from './context.js'
import {
  formFields,
  formValidator,
  looksLikeCredentialName,
  runGatedAdmin,
  secretFieldFor,
  secretRequired,
  splitConfig,
  validationProblems,
  viewConfig,
  withAdminHub,
  type FormField,
  type RefusedToolResult,
  type SecretRequired,
} from './configure-support.js'
import {
  createInstanceFor,
  defaultInstanceName,
  deviceReadBack,
  findExistingDevice,
  resolveLanding,
  type Landing,
} from './configure-camera-landing.js'
import { rejectionReason } from './configure-secret-drop.js'
import { resolveLinkBase } from './ops-events.js'
import { cap, readQuery, reasonOf, withHub, type NoSessionResult } from './ops-hub.js'

export const UNSUPPORTED_HINT = 'use support_diagnose_camera / support_draft_issue'

const MAX_PROVIDERS = 40
const MAX_CANDIDATES = 50
const DEVICE_PROVIDER = 'device-provider'

export interface UnsupportedResult {
  readonly status: 'unsupported'
  readonly provider?: string
  readonly reason: string
  readonly hint: string
}

function unsupported(reason: string, provider?: string): UnsupportedResult {
  return {
    status: 'unsupported',
    ...(provider !== undefined ? { provider } : {}),
    reason,
    hint: UNSUPPORTED_HINT,
  }
}

// ---------------------------------------------------------------------------
// the installed and the available providers

const CapabilityEntry = z.union([z.string(), z.looseObject({ name: z.string() })])

const InstalledAddonShape = z.looseObject({
  manifest: z.looseObject({
    id: z.string(),
    name: z.string().optional(),
    description: z.string().optional(),
    packageName: z.string(),
    packageVersion: z.string(),
    capabilities: z.array(CapabilityEntry).optional(),
  }),
})

const CatalogShape = z.looseObject({
  name: z.string(),
  version: z.string(),
  description: z.string(),
  keywords: z.array(z.string()),
  installed: z.boolean(),
  capabilities: z.array(z.string()).nullable(),
})

const DiscoveryProvidersShape = z.looseObject({
  providers: z.array(z.looseObject({ addonId: z.string(), label: z.string() })),
})

export interface InstalledProvider {
  readonly addonId: string
  readonly name: string
  readonly description: string | null
  readonly packageName: string
  readonly version: string
  readonly discovery: boolean | null
}

export interface AvailableProvider {
  readonly packageName: string
  readonly version: string
  readonly description: string
  readonly keywords: readonly string[]
}

function capabilityName(entry: z.infer<typeof CapabilityEntry>): string {
  return typeof entry === 'string' ? entry : entry.name
}

async function readInstalledProviders(
  client: HubClient,
): Promise<{ ok: true; value: readonly InstalledProvider[] } | { ok: false; reason: string }> {
  const [list, discovery] = await Promise.all([
    readQuery(client, 'addons.list', {}, z.array(InstalledAddonShape)),
    readQuery(client, 'deviceManager.discoveryProviders', {}, DiscoveryProvidersShape),
  ])
  if (!list.ok) return list
  const discoverable = discovery.ok
    ? new Set(discovery.value.providers.map((p) => p.addonId))
    : null
  return {
    ok: true,
    value: list.value
      .filter((a) => (a.manifest.capabilities ?? []).map(capabilityName).includes(DEVICE_PROVIDER))
      .map((a) => ({
        addonId: a.manifest.id,
        name: a.manifest.name ?? a.manifest.id,
        description: a.manifest.description ?? null,
        packageName: a.manifest.packageName,
        version: a.manifest.packageVersion,
        discovery: discoverable === null ? null : discoverable.has(a.manifest.id),
      })),
  }
}

function matchesQuery(haystack: readonly string[], query: string): boolean {
  const words = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3)
  if (words.length === 0) return false
  const joined = haystack.join(' ').toLowerCase()
  return words.some((w) => joined.includes(w))
}

export interface CameraProvidersResult {
  readonly status: 'ok' | 'unavailable'
  readonly installed?: readonly InstalledProvider[]
  readonly available?: readonly AvailableProvider[]
  readonly truncated?: number
  readonly reason?: string
  readonly note?: string
}

export async function configureCameraProviders(
  ctx: McpContext,
  query: string | undefined,
): Promise<CameraProvidersResult | UnsupportedResult | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const [installed, catalog] = await Promise.all([
      readInstalledProviders(client),
      readQuery(
        client,
        'addons.searchAvailable',
        { capability: DEVICE_PROVIDER },
        z.array(CatalogShape),
      ),
    ])
    if (!installed.ok) return { status: 'unavailable', reason: installed.reason }
    const installedPackages = new Set(installed.value.map((p) => p.packageName))
    const available: AvailableProvider[] = catalog.ok
      ? catalog.value
          .filter((c) => !c.installed && !installedPackages.has(c.name))
          .map((c) => ({
            packageName: c.name,
            version: c.version,
            description: c.description,
            keywords: c.keywords,
          }))
      : []
    const trimmed = query?.trim() ?? ''
    const keepInstalled =
      trimmed === ''
        ? installed.value
        : installed.value.filter((p) =>
            matchesQuery([p.addonId, p.name, p.description ?? '', p.packageName], trimmed),
          )
    const keepAvailable =
      trimmed === ''
        ? available
        : available.filter((p) =>
            matchesQuery([p.packageName, p.description, ...p.keywords], trimmed),
          )
    if (trimmed !== '' && keepInstalled.length === 0 && keepAvailable.length === 0) {
      return unsupported(
        `no installed or published camera provider matches "${trimmed}" by name, description or keywords`,
      )
    }
    const cappedAvailable = cap(keepAvailable, MAX_PROVIDERS)
    return {
      status: 'ok',
      installed: keepInstalled,
      available: cappedAvailable.items,
      truncated: cappedAvailable.truncated,
      ...(catalog.ok ? {} : { reason: `catalog unreadable: ${catalog.reason}` }),
      note: 'A provider manifest declares no brand or model list; matching is on name, description and keywords.',
    }
  })
}

// ---------------------------------------------------------------------------
// configure_camera_discover

const CandidateShape = z.looseObject({
  stableId: z.string(),
  type: z.string(),
  suggestedName: z.string(),
  prefilledConfig: z.record(z.string(), z.unknown()),
})

const DiscoverShape = z.looseObject({ candidates: z.array(CandidateShape) })

export interface DiscoveredCamera {
  readonly stableId: string
  readonly type: string
  readonly suggestedName: string
  /** Non-secret prefilled fields; a credential-looking one is reduced to set/unset. */
  readonly config: { readonly [key: string]: unknown }
  readonly secrets: { readonly [key: string]: 'set' | 'unset' }
}

export interface CameraDiscoverResult {
  readonly status: 'ok' | 'unavailable' | 'secret-required'
  readonly addonId?: string
  readonly candidates?: readonly DiscoveredCamera[]
  readonly truncated?: number
  readonly reason?: string
  readonly secret?: SecretRequired
  readonly note?: string
}

export interface CameraDiscoverArgs {
  readonly addonId: string
  readonly params?: { readonly [key: string]: unknown }
}

export async function configureCameraDiscover(
  ctx: McpContext,
  args: CameraDiscoverArgs,
): Promise<CameraDiscoverResult | UnsupportedResult | NoSessionResult | RefusedToolResult> {
  return withAdminHub(ctx, async ({ client }) => {
    const providers = await readQuery(
      client,
      'deviceManager.discoveryProviders',
      {},
      DiscoveryProvidersShape,
    )
    if (!providers.ok) return { status: 'unavailable', reason: providers.reason }
    if (!providers.value.providers.some((p) => p.addonId === args.addonId)) {
      return unsupported(
        `"${args.addonId}" is not an installed provider with discovery (see configure_camera_providers)`,
        args.addonId,
      )
    }
    const credentialKey = Object.keys(args.params ?? {}).find(looksLikeCredentialName)
    if (credentialKey !== undefined) {
      const link = await resolveLinkBase(client)
      return {
        status: 'secret-required',
        reason: `params.${credentialKey} looks like a credential and was NOT sent. Discovery that needs a credential is run from the admin UI.`,
        secret: secretRequired(
          secretFieldFor(credentialKey, []),
          link.base === null ? null : `${link.base}/integrations/${args.addonId}`,
        ),
      }
    }
    let raw: unknown
    try {
      // A scan of the local network: it changes no hub state.
      raw = await client.call('POST', 'deviceManager.discoverProvider', {
        addonId: args.addonId,
        ...(args.params !== undefined ? { params: args.params } : {}),
      })
    } catch (err) {
      return {
        status: 'unavailable',
        addonId: args.addonId,
        reason: reasonOf(err),
      }
    }
    const parsed = DiscoverShape.safeParse(raw)
    if (!parsed.success) {
      return {
        status: 'unavailable',
        addonId: args.addonId,
        reason: 'the hub answered in an unexpected shape',
      }
    }
    const capped = cap(parsed.data.candidates, MAX_CANDIDATES)
    return {
      status: 'ok',
      addonId: args.addonId,
      candidates: capped.items.map((c) => {
        const view = viewConfig([], c.prefilledConfig)
        return {
          stableId: c.stableId,
          type: c.type,
          suggestedName: c.suggestedName,
          config: view.values,
          secrets: view.secrets,
        }
      }),
      truncated: capped.truncated,
      note: 'Add one with configure_camera_add, using these fields as `config`.',
    }
  })
}

// ---------------------------------------------------------------------------
// configure_camera_add

export interface AddCameraArgs {
  readonly addonId: string
  readonly config: { readonly [key: string]: unknown }
  /** The integration the camera goes into; needed only when the provider has several. */
  readonly integrationId?: string
}

export const ADD_CAMERA_TOOL = 'configure_camera_add'

type AddPlan =
  | {
      readonly ok: true
      readonly providerName: string
      readonly fields: readonly FormField[]
      readonly safe: { readonly [key: string]: unknown }
      readonly secretNeeds: readonly FormField[]
    }
  | {
      readonly ok: false
      readonly problems: readonly string[]
      readonly unsupported?: UnsupportedResult
      readonly secret?: readonly FormField[]
    }

export async function planAdd(client: HubClient, args: AddCameraArgs): Promise<AddPlan> {
  const installed = await readInstalledProviders(client)
  if (!installed.ok) return { ok: false, problems: [installed.reason] }
  const provider = installed.value.find((p) => p.addonId === args.addonId)
  if (provider === undefined) {
    return {
      ok: false,
      problems: [`"${args.addonId}" is not an installed camera provider`],
      unsupported: unsupported(
        `"${args.addonId}" is not an installed camera provider (see configure_camera_providers; an uninstalled one is added with configure_addon_install first)`,
        args.addonId,
      ),
    }
  }
  const schema = await readQuery(
    client,
    'deviceManager.getCreationSchema',
    { addonId: args.addonId, type: 'camera' },
    z.unknown(),
  )
  if (!schema.ok) return { ok: false, problems: [schema.reason] }
  if (schema.value === null || schema.value === undefined) {
    return {
      ok: false,
      problems: [`${args.addonId} does not support adding a camera by hand`],
      unsupported: unsupported(
        `${args.addonId} has no manual creation form (it may only discover)`,
        args.addonId,
      ),
    }
  }
  const fields = formFields(schema.value)
  if (fields === null) {
    return {
      ok: false,
      problems: [`the ${args.addonId} creation form could not be read`],
    }
  }
  const split = splitConfig(fields, args.config)
  if (split.suppliedSecretKeys.length > 0) {
    return {
      ok: false,
      problems: [
        `secret field(s) ${split.suppliedSecretKeys.join(', ')} were supplied as a tool argument and were NOT used. Remove them; the operator types secrets in the admin UI.`,
      ],
      secret: split.suppliedSecretKeys.map((k) => secretFieldFor(k, fields)),
    }
  }
  if (split.unknownKeys.length > 0) {
    return {
      ok: false,
      problems: [
        `fields not in the ${args.addonId} creation form: ${split.unknownKeys.join(', ')}`,
      ],
    }
  }
  const checked = formValidator(fields).safeParse(split.safe)
  if (!checked.success) return { ok: false, problems: validationProblems(checked.error) }
  const existing = await findExistingDevice(client, args.addonId, split.safe, fields)
  if (!existing.ok) return { ok: false, problems: [existing.reason] }
  if (existing.value !== null) {
    return {
      ok: false,
      problems: [
        `${args.addonId} already has "${existing.value.name}" (device ${existing.value.id}) with ${existing.value.matched} (an unset field counts as its form default; checked across all of the provider's integrations); not added twice`,
      ],
    }
  }
  return {
    ok: true,
    providerName: provider.name,
    fields,
    safe: split.safe,
    secretNeeds: fields.filter((f) => f.secret && f.required),
  }
}

export async function providerPage(client: HubClient, addonId: string): Promise<string | null> {
  const link = await resolveLinkBase(client)
  return link.base === null ? null : `${link.base}/integrations/${addonId}`
}

export interface AddCameraResult {
  readonly created: boolean
  readonly deviceId?: number
  readonly name?: string
  /** The integration the device was written into; null when the provider has none. */
  readonly integrationId?: string | null
  /** True only when the device was found again in the hub's device list after the write. */
  readonly verified?: boolean
  readonly adminUi: string | null
  readonly incompleteUntilSecretSet: readonly SecretRequired[]
  /** The hub's refusal, when it did not create the device. */
  readonly error?: string
}

const CreatedShape = z.looseObject({ id: z.number(), name: z.string() })

/** A one-line description of where the camera would land, for the preview. */
export function describeLanding(landing: Landing): {
  readonly [key: string]: unknown
} {
  switch (landing.kind) {
    case 'instance':
      return { integrationId: landing.integrationId, name: landing.name }
    case 'new-instance':
      return { createsIntegration: true }
    case 'choose':
      return { options: landing.options }
    case 'none':
      return {
        integrationId: null,
        note: 'this provider has no integrations; the device is created without one',
      }
  }
}

/** The problem text of a landing that cannot take a device yet, or null when it can. */
export function landingProblem(landing: Landing): string | null {
  return landing.kind === 'choose'
    ? `the provider has several integrations (${landing.options.map((o) => `${o.id} "${o.name}"`).join(', ')}); pass integrationId to say which one`
    : null
}

export interface ManualAddOutcome {
  readonly created: boolean
  readonly deviceId?: number
  readonly name?: string
  readonly integrationId: string | null
  readonly verified: boolean
  readonly error?: string
}

/**
 * The write of a manual add: the integration first (created when the provider needs one),
 * then `createDevice` WITH its `integrationId`, then a read of the device list. `created`
 * is true only for a device that was read back.
 */
export async function manualAdd(
  client: HubClient,
  args: AddCameraArgs,
  providerName: string,
  safe: { readonly [key: string]: unknown },
  landing: Landing,
  /** Secret form values read from creation drops (D1179); sent in the body of the one write, nowhere else. */
  secretValues: { readonly [field: string]: string } = {},
): Promise<ManualAddOutcome> {
  let integrationId: string | null = null
  if (landing.kind === 'instance') integrationId = landing.integrationId
  if (landing.kind === 'choose') {
    return {
      created: false,
      integrationId: null,
      verified: false,
      error: landingProblem(landing) ?? '',
    }
  }
  if (landing.kind === 'new-instance') {
    const made = await createInstanceFor(client, args.addonId, {
      name: defaultInstanceName(providerName),
      kind: landing.instanceKind,
    })
    if (!made.ok) {
      return {
        created: false,
        integrationId: null,
        verified: false,
        error: `the integration could not be created: ${made.reason}`,
      }
    }
    integrationId = made.id
  }
  let raw: unknown
  try {
    raw = await client.call('POST', 'deviceManager.createDevice', {
      addonId: args.addonId,
      type: 'camera',
      config: { ...safe, ...secretValues },
      ...(integrationId !== null ? { integrationId } : {}),
    })
  } catch (err) {
    return {
      created: false,
      integrationId,
      verified: false,
      // The hub's own message can repeat the request body, password included.
      error: Object.keys(secretValues).length > 0 ? rejectionReason(err) : reasonOf(err),
    }
  }
  const created = CreatedShape.safeParse(raw)
  if (!created.success) {
    return {
      created: false,
      integrationId,
      verified: false,
      error: 'the hub answered in an unexpected shape; check the Devices page before retrying',
    }
  }
  const seen = await deviceReadBack(client, args.addonId, created.data.id)
  if (seen !== 'present') {
    return {
      created: false,
      deviceId: created.data.id,
      name: created.data.name,
      integrationId,
      verified: false,
      error:
        seen === 'absent'
          ? 'the hub answered the create but the device is not in its device list'
          : 'the hub answered the create but the device list could not be read back',
    }
  }
  return {
    created: true,
    deviceId: created.data.id,
    name: created.data.name,
    integrationId,
    verified: true,
  }
}

export function addCameraSpec(client: HubClient): GatedToolSpec<AddCameraArgs> {
  return {
    tool: ADD_CAMERA_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const plan = await planAdd(client, args)
      const link = await providerPage(client, args.addonId)
      if (!plan.ok) {
        return {
          confirmable: false,
          describe: {
            problems: plan.problems,
            ...(plan.unsupported !== undefined ? { unsupported: plan.unsupported } : {}),
            ...(plan.secret !== undefined
              ? {
                  secretRequired: plan.secret.map((f) => secretRequired(f, link)),
                }
              : {}),
          },
        }
      }
      const landing = await resolveLanding(client, args.addonId, args.integrationId)
      if (!landing.ok) return { confirmable: false, describe: { problems: [landing.reason] } }
      const problem = landingProblem(landing.value)
      if (problem !== null) {
        return {
          confirmable: false,
          describe: {
            problems: [problem],
            lands: describeLanding(landing.value),
          },
        }
      }
      return {
        confirmable: true,
        describe: {
          action: 'add camera',
          provider: args.addonId,
          lands: describeLanding(landing.value),
          config: plan.safe,
          incompleteUntilSecretSet: plan.secretNeeds.map((f) => secretRequired(f, link)),
          note:
            plan.secretNeeds.length > 0
              ? 'The provider may refuse to create the camera before its secret exists; if so the answer says so and points at the admin UI form.'
              : 'Nothing secret is needed.',
        },
      }
    },
    async execute(args): Promise<AddCameraResult> {
      const plan = await planAdd(client, args)
      if (!plan.ok) throw new Error(plan.problems.join('; '))
      const link = await providerPage(client, args.addonId)
      const needs = plan.secretNeeds.map((f) => secretRequired(f, link))
      const landing = await resolveLanding(client, args.addonId, args.integrationId)
      if (!landing.ok) {
        return {
          created: false,
          adminUi: link,
          incompleteUntilSecretSet: needs,
          error: landing.reason,
        }
      }
      const out = await manualAdd(client, args, plan.providerName, plan.safe, landing.value)
      if (!out.created || out.deviceId === undefined) {
        return {
          created: false,
          ...(out.deviceId !== undefined ? { deviceId: out.deviceId } : {}),
          integrationId: out.integrationId,
          verified: false,
          adminUi: link,
          incompleteUntilSecretSet: needs,
          ...(out.error !== undefined ? { error: out.error } : {}),
        }
      }
      const base = await resolveLinkBase(client)
      return {
        created: true,
        deviceId: out.deviceId,
        ...(out.name !== undefined ? { name: out.name } : {}),
        integrationId: out.integrationId,
        verified: true,
        adminUi: base.base === null ? null : `${base.base}${devicePath(out.deviceId)}`,
        incompleteUntilSecretSet: needs,
      }
    },
  }
}

export async function addCamera(
  ctx: McpContext,
  args: AddCameraArgs,
  confirmToken: string | undefined,
): Promise<GatedResult | NoSessionResult> {
  return runGatedAdmin(ctx, (client) => addCameraSpec(client), args, confirmToken)
}

// ---------------------------------------------------------------------------

export function registerCameraTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    'configure_camera_providers',
    'Installed camera-provider addons and the published ones not yet installed. A manifest declares no brand/model list, so `query` matches on name, description and keywords; a brand nothing matches is `unsupported` with a pointer to support_diagnose_camera / support_draft_issue.',
    { query: z.string().max(100).optional() },
    async ({ query }): Promise<ToolTextResult> => text(await configureCameraProviders(ctx, query)),
  )

  server.tool(
    'configure_camera_discover',
    'Scan the network through one camera provider (the admin UI "add camera" discovery) and list the candidates with the non-secret fields to pass to configure_camera_add. Changes nothing on the hub. A credential in `params` is refused (`secret-required`). Needs an admin `dominevo login`.',
    {
      addonId: z.string().min(1),
      params: z.record(z.string(), z.unknown()).optional(),
    },
    async ({ addonId, params }): Promise<ToolTextResult> =>
      text(
        await configureCameraDiscover(ctx, {
          addonId,
          ...(params !== undefined ? { params } : {}),
        }),
      ),
  )

  server.tool(
    ADD_CAMERA_TOOL,
    "Add a camera through a provider's creation form (the fields are the provider's own schema). Two steps: call without confirm_token for a preview and a one-shot token, then again with the SAME arguments and that token. The camera is written into the provider's integration (created when it has none; `integrationId` picks one when it has several) and is read back from the device list before the answer says `created`. `config` takes NON-secret fields only; a password is refused and the answer carries the admin-UI link where the operator types it (`secret-required`). A provider that is not installed or has no manual form is `unsupported`.",
    {
      addonId: z.string().min(1),
      config: z.record(z.string(), z.unknown()),
      integrationId: z.string().min(1).optional(),
      confirm_token: z.string().optional(),
    },
    async ({ addonId, config, integrationId, confirm_token }): Promise<ToolTextResult> =>
      text(
        await addCamera(
          ctx,
          {
            addonId,
            config,
            ...(integrationId !== undefined ? { integrationId } : {}),
          },
          confirm_token,
        ),
      ),
  )
}
