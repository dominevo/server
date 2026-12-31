/**
 * `configure_camera_probe` (planning#1206, D1179): try a camera's credentials, or read its streams.
 *
 * Before creation: the provider's own form probe (`deviceManager.testCreationField`, the admin UI's
 * "detect" button), run with the password the user pasted into a creation drop. After creation: the
 * resolution, codec and frame rate of each stream (`deviceManager.probeStreams`). It changes no hub
 * state, so it is not gated like a write; it needs an admin session like the scan.
 *
 * The password is read into a local and sent in the probe's body. What the provider answers is shown
 * with every literal occurrence of each drop value removed (raw, URI-encoded, base64) and cut to 300
 * characters: a NARROWER guarantee than D1143's fixed sentence, because a probe whose failure reason is
 * hidden cannot be used to diagnose anything (D1179). A thrown hub error is code and status only.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  confirmationCaller,
  runGated,
  type DryRunOutcome,
  type GatedResult,
  type GatedToolSpec,
  type HubClient,
  type HubConnection,
} from '@dominevo/develop'
import { z } from 'zod'
import {
  isSetupCandidate,
  refusedParamKeys,
  overrideReason,
  scanCandidate,
  type ScannedCandidate,
} from './configure-camera-adopt.js'
import {
  readDrop,
  rejectionReason,
  resolveDrops,
  type CreationDrop,
  type DropRef,
} from './configure-secret-drop.js'
import {
  formFields,
  splitConfig,
  withAdminHub,
  type FormField,
  type RefusedToolResult,
} from './configure-support.js'
import type { McpContext, ToolTextResult } from './context.js'
import { readQuery, type NoSessionResult } from './ops-hub.js'
import { text } from './tool-result.js'

export const PROBE_CAMERA_TOOL = 'configure_camera_probe'

/** What a probe may say of the provider's own text. */
export const PROBE_TEXT_LIMIT = 300
/** A provider message is cut to this BEFORE the scrub, so the scrub's work is bounded. */
const SCRUB_INPUT_LIMIT = 4096
const REMOVED = '[removed]'
const CAMERA_TYPE = 'camera'

export interface ProbeCameraArgs {
  /** A candidate from configure_camera_scan. */
  readonly candidateId?: string
  /** A camera typed by hand: the provider and its non-secret form values. */
  readonly manual?: {
    readonly addonId: string
    readonly config?: { readonly [key: string]: unknown }
  }
  readonly params?: { readonly [key: string]: unknown }
  readonly secretDrops?: readonly DropRef[]
  /** An existing device: read its streams instead. */
  readonly deviceId?: number
}

const FieldProbeShape = z.looseObject({
  status: z.enum(['ok', 'error']),
  labels: z.array(z.string()).optional(),
  error: z.string().optional(),
})

const StreamRowsShape = z.array(
  z.looseObject({
    streamId: z.string(),
    width: z.number().optional(),
    height: z.number().optional(),
    codec: z.string().optional(),
    fps: z.number().optional(),
    bitrateKbps: z.number().optional(),
  }),
)

const escapeReserved = (v: string): string =>
  v.replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const lowerHex = (v: string): string => v.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())
const escapeHtml = (v: string, quote: string): string =>
  v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, quote)

/** The forms of a value a provider message may repeat: typed, URL-, form-, JSON-, HTML-encoded, base64. */
function variantsOf(value: string): readonly string[] {
  const uri = encodeURIComponent(value)
  const percent = [uri, escapeReserved(uri)]
  const encoded = percent.flatMap((p) => [p, lowerHex(p), p.replace(/%20/gi, '+')])
  const json = JSON.stringify(value).slice(1, -1)
  const b64 = Buffer.from(value).toString('base64')
  const all = [
    value,
    ...encoded,
    json,
    json.replace(/\//g, '\\/'),
    escapeHtml(value, '&#39;'),
    escapeHtml(value, '&#x27;'),
    b64,
    b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  ]
  return [...new Set(all)].filter((v) => v !== '').toSorted((x, y) => y.length - x.length)
}

const regexEscape = (v: string): string => v.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')
/** A hex string matched in either case, digit by digit. */
const hexAnyCase = (h: string): string =>
  h.replace(/[a-f]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`)
const NAMED_ENTITIES: { readonly [char: string]: readonly string[] } = {
  '&': ['&amp;'],
  '<': ['&lt;'],
  '>': ['&gt;'],
  '"': ['&quot;'],
  "'": ['&apos;'],
}

/** Every spelling one character may take in a provider message, as a regex alternation. */
function charForms(char: string): string {
  const cp = char.codePointAt(0) ?? 0
  const forms = [regexEscape(char)]
  const uri = cp < 0x80 ? `%${cp.toString(16).padStart(2, '0')}` : encodeURIComponent(char)
  forms.push(hexAnyCase(regexEscape(uri)))
  if (char === ' ') forms.push('\\+')
  const units = Array.from({ length: char.length }, (_, i) => char.charCodeAt(i))
  forms.push(units.map((u) => `\\\\${'u'}${hexAnyCase(u.toString(16).padStart(4, '0'))}`).join(''))
  forms.push(regexEscape(JSON.stringify(char).slice(1, -1)))
  forms.push(`&#0{0,8}${cp};`, `&#[xX]0{0,8}${hexAnyCase(cp.toString(16))};`)
  for (const named of NAMED_ENTITIES[char] ?? []) forms.push(regexEscape(named))
  if (char === "'") forms.push('&#39;')
  return `(?:${[...new Set(forms)].join('|')})`
}

/** One regex for a value in which each character may be spelled any of the ways above, mixed freely. */
function spellingsOf(value: string): RegExp {
  return new RegExp(Array.from(value).map(charForms).join(''), 'g')
}

/** Remove every literal occurrence of each value in those forms, then cut to the limit. */
export function scrubDropValues(textIn: string, values: readonly string[]): string {
  let out = textIn.slice(0, SCRUB_INPUT_LIMIT)
  for (const value of values) {
    if (value === '') continue
    for (const form of variantsOf(value)) out = out.split(form).join(REMOVED)
    out = out.replace(spellingsOf(value), REMOVED)
  }
  return out.slice(0, PROBE_TEXT_LIMIT)
}

export interface ProbeFieldResult {
  readonly field: string
  readonly status: 'ok' | 'error' | 'unavailable'
  readonly labels?: readonly string[]
  readonly error?: string
}

export interface ProbeCredentialsResult {
  readonly status: 'ok' | 'error' | 'no-probe'
  readonly provider: string
  readonly probes: readonly ProbeFieldResult[]
  /** With one probe field: its labels and message, scrubbed, at the top. */
  readonly labels?: readonly string[]
  readonly error?: string
  readonly note?: string
  /** The non-secret config the provider was tried with: where the password went. */
  readonly sendsTo?: { readonly [key: string]: unknown }
}

export interface ProbeStreamsResult {
  readonly status: 'ok'
  readonly deviceId: number
  readonly streams: readonly z.infer<typeof StreamRowsShape>[number][]
}

function refuse(reason: string): RefusedToolResult {
  return { status: 'refused', reason }
}

async function readForm(
  client: HubClient,
  addonId: string,
  type: string,
): Promise<readonly FormField[] | null> {
  const read = await readQuery(
    client,
    'deviceManager.getCreationSchema',
    { addonId, type },
    z.unknown(),
  )
  return read.ok ? formFields(read.value) : null
}

function scoped(
  candidateId: string,
  addonId: string,
  type: string,
  drops: readonly CreationDrop[],
) {
  return drops.filter((d) => {
    const t = d.drop.target
    if (t.kind !== 'device-creation' || t.addonId !== addonId || t.deviceType !== type) return false
    return d.ref.candidateIds === undefined || d.ref.candidateIds.includes(candidateId)
  })
}

async function probeStreams(
  client: HubClient,
  deviceId: number,
): Promise<ProbeStreamsResult | RefusedToolResult> {
  let raw: unknown
  try {
    raw = await client.call('POST', 'deviceManager.probeStreams', { deviceId })
  } catch (err) {
    return refuse(
      `the hub could not probe the streams of device ${deviceId}: ${rejectionReason(err)}`,
    )
  }
  const rows = StreamRowsShape.safeParse(raw)
  if (!rows.success) return refuse('the hub answered the stream probe in an unexpected shape')
  return {
    status: 'ok',
    deviceId,
    streams: rows.data.map((r) => ({
      streamId: r.streamId,
      ...(r.width !== undefined ? { width: r.width } : {}),
      ...(r.height !== undefined ? { height: r.height } : {}),
      ...(r.codec !== undefined ? { codec: r.codec } : {}),
      ...(r.fps !== undefined ? { fps: r.fps } : {}),
      ...(r.bitrateKbps !== undefined ? { bitrateKbps: r.bitrateKbps } : {}),
    })),
  }
}

/** What a probe is about to send: the form, its non-secret values, and the drop values in locals. */
interface PreparedProbe {
  readonly addonId: string
  readonly type: string
  readonly probeFields: readonly FormField[]
  /** The non-secret form values the provider is tried with: the address among them. */
  readonly safe: { readonly [key: string]: unknown }
  readonly secrets: { readonly [field: string]: string }
}

async function prepare(
  ctx: McpContext,
  connection: HubConnection,
  args: ProbeCameraArgs,
): Promise<PreparedProbe | RefusedToolResult> {
  const client = connection.client
  let addonId: string
  let type = CAMERA_TYPE
  let candidateId: string
  let prefilled: { readonly [key: string]: unknown } = {}
  if (args.candidateId !== undefined) {
    candidateId = args.candidateId
    const found = await scanCandidate(client, candidateId)
    if (!found.ok) return refuse(found.reason)
    const item: ScannedCandidate = found.item
    if (isSetupCandidate(item.candidate)) {
      return refuse('this candidate sets an integration up; there is no credential to probe yet')
    }
    addonId = item.addonId
    type = item.candidate.type
    prefilled = item.candidate.prefilledConfig
  } else if (args.manual !== undefined) {
    addonId = args.manual.addonId
    candidateId = `manual::${addonId}`
    prefilled = args.manual.config ?? {}
  } else {
    return refuse('pass exactly one of candidateId, manual, or deviceId')
  }

  const fields = await readForm(client, addonId, type)
  if (fields === null) return refuse(`the creation form of ${addonId} could not be read`)
  if (args.candidateId !== undefined) {
    const refused = refusedParamKeys(fields, prefilled, args.params ?? {})
    if (refused.length > 0) return refuse(overrideReason(refused))
  }
  const split = splitConfig(fields, { ...prefilled, ...args.params })
  const secretKeys = splitConfig(fields, args.params ?? {}).suppliedSecretKeys
  if (secretKeys.length > 0) {
    return refuse(
      `secret field(s) ${secretKeys.join(', ')} were passed as params and were NOT used: a password never goes in a tool argument. Ask for it with configure_secret_request kind="device-creation" and pass the dropId as secretDrops.`,
    )
  }

  const refs = args.secretDrops ?? []
  const resolved =
    refs.length === 0 ? { ok: true as const, drops: [] } : await resolveDrops(ctx, connection, refs)
  if (!resolved.ok) return refuse(resolved.reason)
  const secrets: { [field: string]: string } = {}
  for (const { drop } of scoped(candidateId, addonId, type, resolved.drops)) {
    const read = await readDrop(ctx, drop)
    if (read.state !== 'filled') {
      return refuse(
        `the drop for "${drop.field}" is ${read.state}: paste the value in its file and save, then try again`,
      )
    }
    secrets[drop.field] = read.value
  }
  return {
    addonId,
    type,
    probeFields: fields.filter((f) => f.type === 'probe'),
    safe: split.safe,
    secrets,
  }
}

async function runProbe(
  client: HubClient,
  prepared: PreparedProbe,
): Promise<ProbeCredentialsResult> {
  const { addonId, type, probeFields, secrets } = prepared
  if (probeFields.length === 0) {
    return {
      status: 'no-probe',
      provider: addonId,
      probes: [],
      note: `no probe available: the ${addonId} creation form has no field that tests a credential; add the camera and read its streams with configure_camera_probe deviceId`,
    }
  }
  const formValues = { ...prepared.safe, ...secrets }
  const values = Object.values(secrets)
  const probes: ProbeFieldResult[] = []
  for (const field of probeFields) {
    try {
      const raw = await client.call('POST', 'deviceManager.testCreationField', {
        addonId,
        type,
        key: field.key,
        value: formValues[field.key] ?? null,
        formValues,
      })
      const parsed = FieldProbeShape.safeParse(raw)
      if (!parsed.success) {
        probes.push({
          field: field.key,
          status: 'unavailable',
          error: 'the hub answered the probe in an unexpected shape',
        })
        continue
      }
      probes.push({
        field: field.key,
        status: parsed.data.status,
        ...(parsed.data.labels !== undefined
          ? {
              labels: parsed.data.labels.map((l) => scrubDropValues(l, values)),
            }
          : {}),
        ...(parsed.data.error !== undefined
          ? { error: scrubDropValues(parsed.data.error, values) }
          : {}),
      })
    } catch (err) {
      probes.push({
        field: field.key,
        status: 'unavailable',
        error: rejectionReason(err),
      })
    }
  }
  const first = probes.length === 1 ? probes[0] : undefined
  return {
    status: probes.every((p) => p.status === 'ok') ? 'ok' : 'error',
    provider: addonId,
    probes,
    sendsTo: prepared.safe,
    ...(first?.labels !== undefined ? { labels: first.labels } : {}),
    ...(first?.error !== undefined ? { error: first.error } : {}),
  }
}

/**
 * A probe by hand with a drop sends the password to an address the model typed: the operator confirms
 * that address and the drop state first (D1179). The same gate the adoption uses.
 */
function manualProbeSpec(
  ctx: McpContext,
  connection: HubConnection,
): GatedToolSpec<ProbeCameraArgs> {
  return {
    tool: PROBE_CAMERA_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const prepared = await prepare(ctx, connection, args)
      if ('status' in prepared)
        return {
          confirmable: false,
          describe: { problems: [prepared.reason] },
        }
      return {
        confirmable: true,
        describe: {
          action: 'try a camera by hand with a pasted password',
          provider: prepared.addonId,
          sendsTo: prepared.safe,
          secrets: Object.fromEntries(Object.keys(prepared.secrets).map((f) => [f, 'filled'])),
          note: 'The password is sent to the address above and to nothing else; it is not shown, and the drop stays for the later adopt.',
        },
      }
    },
    async execute(args): Promise<ProbeCredentialsResult | RefusedToolResult> {
      const prepared = await prepare(ctx, connection, args)
      if ('status' in prepared) return prepared
      return runProbe(connection.client, prepared)
    },
  }
}

export async function configureCameraProbe(
  ctx: McpContext,
  args: ProbeCameraArgs,
  confirmToken?: string,
): Promise<
  ProbeCredentialsResult | ProbeStreamsResult | RefusedToolResult | GatedResult | NoSessionResult
> {
  return withAdminHub(ctx, async (connection) => {
    const modes = [args.candidateId, args.manual, args.deviceId].filter((m) => m !== undefined)
    if (modes.length !== 1) {
      return refuse(
        'pass exactly one of candidateId (from configure_camera_scan), manual, or deviceId',
      )
    }
    if (args.deviceId !== undefined) return probeStreams(connection.client, args.deviceId)
    if (args.manual !== undefined && (args.secretDrops ?? []).length > 0) {
      const caller = confirmationCaller(connection)
      return runGated(ctx.gate, manualProbeSpec(ctx, connection), args, confirmToken, caller)
    }
    const prepared = await prepare(ctx, connection, args)
    if ('status' in prepared) return prepared
    return runProbe(connection.client, prepared)
  })
}

export function registerCameraProbeTool(server: McpServer, ctx: McpContext): void {
  server.tool(
    PROBE_CAMERA_TOOL,
    'Try a camera before adding it, or read its streams after. Before: pass a `candidateId` from configure_camera_scan (or `manual` {addonId, config}) with the same `params` and `secretDrops` you would give configure_camera_adopt; the provider\'s own credential/detect probe runs with the pasted password and answers ok / error with its labels and message. The message is shown with every occurrence of the password removed and cut to 300 characters (a narrower guarantee than the write tools give); the drop is NOT consumed, so the same drop serves the later adopt. After: pass `deviceId` and get each stream\'s resolution, codec and frame rate (no URL). Changes nothing on the hub. A candidate keeps what the scan found: its `params` may set ONLY a name, username, channel, `enabled` and a poll/interval cadence that names no address (anything else, prefilled or not, is refused: add the camera with manual), and the answer carries `sendsTo`, the non-secret config the password went with. A `manual` camera with a drop is gated: previewed first (its address and the drop state), then run with `confirm_token`, and it needs --allow-mutations. A form with no probe answers "no probe available". Needs an admin `dominevo login`.',
    {
      candidateId: z.string().min(1).optional(),
      manual: z
        .object({
          addonId: z.string().min(1),
          config: z.record(z.string(), z.unknown()).optional(),
        })
        .optional(),
      params: z.record(z.string(), z.unknown()).optional(),
      secretDrops: z
        .array(
          z.object({
            dropId: z.string().min(1),
            candidateIds: z.array(z.string().min(1)).min(1).optional(),
          }),
        )
        .max(10)
        .optional(),
      deviceId: z.number().int().optional(),
      confirm_token: z
        .string()
        .optional()
        .describe(
          'Only for a manual camera with a drop: the token of the preview that showed its address.',
        ),
    },
    async ({
      candidateId,
      manual,
      params,
      secretDrops,
      deviceId,
      confirm_token,
    }): Promise<ToolTextResult> =>
      text(
        await configureCameraProbe(
          ctx,
          {
            ...(candidateId !== undefined ? { candidateId } : {}),
            ...(manual !== undefined
              ? {
                  manual: {
                    addonId: manual.addonId,
                    ...(manual.config !== undefined ? { config: manual.config } : {}),
                  },
                }
              : {}),
            ...(params !== undefined ? { params } : {}),
            ...(secretDrops !== undefined
              ? {
                  secretDrops: secretDrops.map((d) => ({
                    dropId: d.dropId,
                    ...(d.candidateIds !== undefined ? { candidateIds: d.candidateIds } : {}),
                  })),
                }
              : {}),
            ...(deviceId !== undefined ? { deviceId } : {}),
          },
          confirm_token,
        ),
      ),
  )
}
