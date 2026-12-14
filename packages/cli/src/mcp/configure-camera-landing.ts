/**
 * Where a camera lands (planning#1206): the integration (instance) that owns it.
 *
 * A device created or adopted without an `integrationId` is an orphan: the
 * Integrations page does not list it and a cascade delete never reaches it. This
 * file reads the integrations a provider already has, decides which one a new
 * device goes into, creates the instance when the provider needs one that does not
 * exist yet, and reads the device list back so no tool claims a device it did not see.
 */
import type { HubClient } from '@dominevo/develop'
import { defaultIntegrationName } from '@dominevo/types'
import { z } from 'zod'
import type { FormField } from './configure-support.js'
import { readQuery, reasonOf, type Read } from './ops-hub.js'

const IntegrationRowsShape = z.array(z.looseObject({ id: z.string(), name: z.string() }))

const DescribeShape = z.looseObject({
  kinds: z.array(z.looseObject({ id: z.string(), functionCap: z.string().optional() })).optional(),
})

const DeviceRowsShape = z.array(z.looseObject({ id: z.number(), name: z.string() }))

const CreatedInstanceShape = z.looseObject({ id: z.string() })

const DEVICE_PROVIDER_CAP = 'device-provider'

export interface IntegrationRow {
  readonly id: string
  readonly name: string
}

/** The integration a new device is written into. */
export type Landing =
  | {
      readonly kind: 'instance'
      readonly integrationId: string
      readonly name: string
    }
  | { readonly kind: 'new-instance'; readonly instanceKind: string | undefined }
  | { readonly kind: 'choose'; readonly options: readonly IntegrationRow[] }
  /** The provider has no integration concept (it describes no instance kind). */
  | { readonly kind: 'none' }

export async function readIntegrationRows(
  client: HubClient,
  addonId: string,
): Promise<Read<readonly IntegrationRow[]>> {
  const read = await readQuery(
    client,
    'integrations.listByAddon',
    { addonId },
    IntegrationRowsShape,
  )
  if (!read.ok) return read
  return {
    ok: true,
    value: read.value.map((r) => ({ id: r.id, name: r.name })),
  }
}

/** The kind id `createInstance` takes for a device integration of this provider. */
export async function resolveInstanceKind(
  client: HubClient,
  addonId: string,
): Promise<Read<string | undefined | null>> {
  const described = await readQuery(
    client,
    'integrationInstances.describe',
    { addonId },
    DescribeShape,
  )
  if (!described.ok) return described.noProvider === true ? { ok: true, value: null } : described
  const kinds = described.value.kinds ?? []
  if (kinds.length === 0) return { ok: true, value: null }
  const only =
    kinds.length === 1 ? kinds : kinds.filter((k) => k.functionCap === DEVICE_PROVIDER_CAP)
  const first = only[0]
  if (only.length !== 1 || first === undefined) {
    return {
      ok: false,
      reason: `${addonId} offers several instance kinds (${kinds.map((k) => k.id).join(', ')}); create the integration in the admin UI`,
    }
  }
  return { ok: true, value: first.id }
}

export async function resolveLanding(
  client: HubClient,
  addonId: string,
  requested: string | undefined,
): Promise<Read<Landing>> {
  const rows = await readIntegrationRows(client, addonId)
  if (!rows.ok) return rows
  if (requested !== undefined) {
    const found = rows.value.find((r) => r.id === requested)
    if (found === undefined) {
      return {
        ok: false,
        reason: `integrationId "${requested}" is not an integration of ${addonId} (it has: ${rows.value.map((r) => r.id).join(', ') || 'none'})`,
      }
    }
    return {
      ok: true,
      value: { kind: 'instance', integrationId: found.id, name: found.name },
    }
  }
  const only = rows.value[0]
  if (rows.value.length === 1 && only !== undefined) {
    return {
      ok: true,
      value: { kind: 'instance', integrationId: only.id, name: only.name },
    }
  }
  if (rows.value.length > 1) return { ok: true, value: { kind: 'choose', options: rows.value } }
  const kind = await resolveInstanceKind(client, addonId)
  if (!kind.ok) return kind
  if (kind.value === null) return { ok: true, value: { kind: 'none' } }
  return {
    ok: true,
    value: { kind: 'new-instance', instanceKind: kind.value },
  }
}

export type InstanceCreated =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly reason: string }

export interface InstanceDraft {
  readonly name: string
  readonly kind: string | undefined
  readonly values?: { readonly [key: string]: unknown }
  readonly originStableId?: string
}

export function defaultInstanceName(providerLabel: string): string {
  return defaultIntegrationName(providerLabel)
}

export async function createInstanceFor(
  client: HubClient,
  addonId: string,
  draft: InstanceDraft,
): Promise<InstanceCreated> {
  let raw: unknown
  try {
    raw = await client.call('POST', 'integrationInstances.createInstance', {
      addonId,
      name: draft.name,
      ...(draft.kind !== undefined ? { kind: draft.kind } : {}),
      ...(draft.values !== undefined ? { values: draft.values } : {}),
      ...(draft.originStableId !== undefined ? { originStableId: draft.originStableId } : {}),
    })
  } catch (err) {
    return { ok: false, reason: reasonOf(err) }
  }
  const parsed = CreatedInstanceShape.safeParse(raw)
  if (!parsed.success)
    return {
      ok: false,
      reason: 'the hub did not answer the new integration id',
    }
  return { ok: true, id: parsed.data.id }
}

export type ReadBack = 'present' | 'absent' | 'unreadable'

/** One short wait before the single re-read: a provider may register its device a moment late. */
export const READBACK_WAIT_MS = 750

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Read once; when the answer is not `present`, wait once and read ONE more time. No loop. */
async function readTwice(read: () => Promise<ReadBack>): Promise<ReadBack> {
  const first = await read()
  if (first === 'present') return first
  await pause(READBACK_WAIT_MS)
  return read()
}

async function readDevice(client: HubClient, addonId: string, deviceId: number): Promise<ReadBack> {
  const read = await readQuery(
    client,
    'deviceManager.listAll',
    { addonId, projection: 'slim' },
    DeviceRowsShape,
  )
  if (!read.ok) return 'unreadable'
  return read.value.some((d) => d.id === deviceId) ? 'present' : 'absent'
}

/** The ids of the provider's devices as the hub lists them now; unreadable is a reason, never an empty list. */
export async function readDeviceIds(
  client: HubClient,
  addonId: string,
): Promise<Read<ReadonlySet<number>>> {
  const read = await readQuery(
    client,
    'deviceManager.listAll',
    { addonId, projection: 'slim' },
    DeviceRowsShape,
  )
  if (!read.ok) return read
  return { ok: true, value: new Set(read.value.map((d) => d.id)) }
}

/** Re-read the provider's devices and say whether `deviceId` is among them. */
export function deviceReadBack(
  client: HubClient,
  addonId: string,
  deviceId: number,
): Promise<ReadBack> {
  return readTwice(() => readDevice(client, addonId, deviceId))
}

/** Re-read the provider's integrations and say whether `integrationId` is among them. */
export function integrationReadBack(
  client: HubClient,
  addonId: string,
  integrationId: string,
): Promise<ReadBack> {
  return readTwice(async () => {
    const rows = await readIntegrationRows(client, addonId)
    if (!rows.ok) return 'unreadable'
    return rows.value.some((r) => r.id === integrationId) ? 'present' : 'absent'
  })
}

/** Config keys that are unique per unit: a match on one of these alone is the same device. */
const UNIT_KEYS: readonly string[] = ['uid', 'serial', 'mac']

/** Config keys that name where a device is reached: shared by every channel or lens behind it. */
const LOCATION_KEYS: readonly string[] = ['host', 'address', 'ip', 'url']

/** Words that, as a whole segment of a field key, tell two devices at one location apart. */
const DISCRIMINATOR_WORDS: ReadonlySet<string> = new Set([
  'channel',
  'chn',
  'lens',
  'port',
  'stream',
  'index',
  'idx',
  'slot',
])

/** Segments that make a key an address, never a discriminator (`streamUrl` names a place). */
const ADDRESS_WORDS: ReadonlySet<string> = new Set(['url', 'uri', 'path'])

function keySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== '')
    .map((w) => w.toLowerCase())
}

/**
 * A creation-form field that tells two devices at one location apart (a channel, a lens, a
 * port, a stream, an index or a slot), read from the provider's own form by whole key segments
 * (`rtspPort`, `nvr_slot`, `chnNo`). The schema carries no identity marker, so the name is the
 * only signal; a provider whose form has no such field has no discriminator.
 */
export function isDiscriminatorKey(key: string): boolean {
  const words = keySegments(key)
  return words.some((w) => DISCRIMINATOR_WORDS.has(w)) && !words.some((w) => ADDRESS_WORDS.has(w))
}

const ExistingRowsShape = z.array(
  z.looseObject({
    id: z.number(),
    name: z.string(),
    config: z.record(z.string(), z.unknown()).optional(),
  }),
)

export interface ExistingDevice {
  readonly id: number
  readonly name: string
  /** What matched: the unit key, or the location key together with its discriminators. */
  readonly matched: string
}

function norm(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() === '' ? null : v.trim().toLowerCase()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return null
}

const UNSET = '(unset)'

/** The value a field effectively has: the one given, else the form's default, else unset. */
function effective(value: unknown, field: { readonly default: unknown }): string {
  return norm(value) ?? norm(field.default) ?? UNSET
}

/**
 * The idempotence guard of a manual add: a device of the same provider (across ALL of its
 * integrations) that is the same unit. A uid, serial or mac matches on its own. A host, address,
 * ip or url matches only together with EVERY discriminator the provider's creation form
 * declares, each compared by its effective value (given, else the form default, else unset);
 * unset equals unset, so the same host added twice without a port is the same device, while two
 * distinct channels on one host are not. An unreadable device list is a reason, never "no
 * duplicate".
 *
 * The Reolink manual form carries `uid` and no channel or lens field, so a second device with
 * the same uid is a duplicate; lenses and NVR channels come through the integration path.
 */
export async function findExistingDevice(
  client: HubClient,
  addonId: string,
  config: { readonly [key: string]: unknown },
  fields: readonly FormField[],
): Promise<Read<ExistingDevice | null>> {
  const unit = UNIT_KEYS.map((k) => ({ k, v: norm(config[k]) })).filter((e) => e.v !== null)
  const location = LOCATION_KEYS.map((k) => ({ k, v: norm(config[k]) })).filter((e) => e.v !== null)
  const discriminators = fields.filter((f) => isDiscriminatorKey(f.key))
  if (unit.length === 0 && location.length === 0) return { ok: true, value: null }
  const read = await readQuery(
    client,
    'deviceManager.listAll',
    { addonId, projection: 'full' },
    ExistingRowsShape,
  )
  if (!read.ok) {
    return {
      ok: false,
      reason: `could not check for an existing device: ${read.reason}`,
    }
  }
  for (const d of read.value) {
    const have = d.config ?? {}
    const byUnit = unit.find((e) => norm(have[e.k]) === e.v)
    if (byUnit !== undefined) {
      return {
        ok: true,
        value: { id: d.id, name: d.name, matched: `${byUnit.k} ${byUnit.v}` },
      }
    }
    const byLocation = location.find((e) => norm(have[e.k]) === e.v)
    if (byLocation === undefined) continue
    const same = discriminators.every(
      (f) => effective(have[f.key], f) === effective(config[f.key], f),
    )
    if (!same) continue
    const tail = discriminators.map((f) => `${f.key} ${effective(config[f.key], f)}`)
    return {
      ok: true,
      value: {
        id: d.id,
        name: d.name,
        matched: [`${byLocation.k} ${byLocation.v}`, ...tail].join(', '),
      },
    }
  }
  return { ok: true, value: null }
}
