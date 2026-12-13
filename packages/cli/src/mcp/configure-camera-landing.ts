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

/** Config keys that identify a device of a provider, in the order they are tried. */
const IDENTIFYING_KEYS: readonly string[] = ['host', 'address', 'ip', 'uid', 'serial', 'mac', 'url']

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
  readonly key: string
  readonly value: string
}

function identity(config: {
  readonly [key: string]: unknown
}): { key: string; value: string } | null {
  for (const key of IDENTIFYING_KEYS) {
    const v = config[key]
    if (typeof v === 'string' && v.trim() !== '') return { key, value: v.trim().toLowerCase() }
  }
  return null
}

/**
 * The idempotence guard of a manual add: a device of the same provider that already has the
 * same identifying config (host or equivalent). A config with no identifying key is never
 * matched; an unreadable device list is a reason, never "no duplicate".
 */
export async function findExistingDevice(
  client: HubClient,
  addonId: string,
  config: { readonly [key: string]: unknown },
): Promise<Read<ExistingDevice | null>> {
  const wanted = identity(config)
  if (wanted === null) return { ok: true, value: null }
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
    const v = d.config?.[wanted.key]
    if (typeof v === 'string' && v.trim().toLowerCase() === wanted.value) {
      return {
        ok: true,
        value: { id: d.id, name: d.name, key: wanted.key, value: wanted.value },
      }
    }
  }
  return { ok: true, value: null }
}
