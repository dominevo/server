/**
 * Exports: which devices each exporter (Alexa, Google Home, Home Assistant, HomeKit, ONVIF)
 * shows, per instance, and the Home Assistant guide.
 *
 * `device-export` is a collection cap addressed by `addonId`; one exporter may run several
 * instances (a skill, a home, a bridge). The status of an instance carries a pairing block
 * (a QR payload and setup fields; the HomeKit setup code is in it in clear). That block is
 * NEVER read into a tool answer: only the link state, the count and the error are. Showing a
 * device goes through the exporter's own `exposeDevice` / `unexposeDevice`, naming ONE instance.
 */

import { type DryRunOutcome, type GatedToolSpec, type HubClient } from '@dominevo/develop'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { type AdminGatedResult, adminGated, ConfirmTokenSchema } from './configure-common.js'
import type { McpContext, ToolTextResult } from './context.js'
import { type NoSessionResult, type Read, readQuery, withHub } from './ops-hub.js'
import { text } from './tool-result.js'

export const EXPORT_SET_TOOL = 'configure_export_set'

const ProvidersSchema = z.array(z.looseObject({ addonId: z.string() }))
/** Only what a tool may show: the pairing block (`setup`) is not in this schema, so it is dropped. */
const StatusSchema = z.object({
  linkState: z.string().optional(),
  exposedDeviceCount: z.number().optional(),
  error: z.string().nullish(),
})
const ExposedSchema = z.array(
  z.looseObject({
    deviceId: z.union([z.string(), z.number()]),
    exposedName: z.string().optional(),
  }),
)
const InstancesSchema = z.array(
  z.looseObject({
    instanceId: z.string(),
    name: z.string().optional(),
    enabled: z.boolean().optional(),
  }),
)
const KindsSchema = z.array(z.string())
const DeviceListSchema = z.array(
  z.looseObject({ id: z.number(), name: z.string(), type: z.string() }),
)

interface DeviceRef {
  readonly id: number
  readonly name: string
  readonly type: string
}

async function readProviders(
  client: HubClient,
): Promise<readonly string[] | { readonly reason: string }> {
  const read = await readQuery(
    client,
    'addons.listCapabilityProviders',
    { capName: 'device-export' },
    ProvidersSchema,
  )
  return read.ok ? read.value.map((p) => p.addonId) : { reason: read.reason }
}

/** Every device of the hub (any kind): an exporter shows locks, covers and lights as well as cameras. */
async function readDevices(client: HubClient): Promise<Read<readonly DeviceRef[]>> {
  const read = await readQuery(
    client,
    'deviceManager.listAll',
    { projection: 'slim' },
    DeviceListSchema,
  )
  if (!read.ok) return read
  return {
    ok: true,
    value: read.value.map((d) => ({ id: d.id, name: d.name, type: d.type })),
  }
}

export async function readExports(
  ctx: McpContext,
  args: { readonly deviceId?: number },
): Promise<Record<string, unknown> | NoSessionResult> {
  return withHub(ctx, async ({ client }) => {
    const providers = await readProviders(client)
    if (!Array.isArray(providers)) {
      return {
        status: 'unavailable' as const,
        reason: 'reason' in providers ? providers.reason : 'no providers',
      }
    }
    const devices = await readDevices(client)
    const names = new Map(devices.ok ? devices.value.map((d) => [d.id, d.name]) : [])
    const rows = await Promise.all(
      providers.map(async (addonId) => {
        const [instances, kinds] = await Promise.all([
          readQuery(client, 'deviceExport.listInstances', { addonId }, InstancesSchema),
          readQuery(client, 'deviceExport.listSupportedDeviceKinds', { addonId }, KindsSchema),
        ])
        const perInstance = await Promise.all(
          (instances.ok ? instances.value : []).map(async (instance) => {
            const base = {
              instanceId: instance.instanceId,
              name: instance.name ?? instance.instanceId,
              enabled: instance.enabled !== false,
            }
            // A disabled instance runs nothing to read: it is listed, not queried.
            if (!base.enabled) return { ...base, devices: [] }
            const pin = { addonId, instanceId: instance.instanceId }
            const [status, exposed] = await Promise.all([
              readQuery(client, 'deviceExport.getStatus', pin, StatusSchema),
              readQuery(client, 'deviceExport.listExposedDevices', pin, ExposedSchema),
            ])
            const exposedRows = exposed.ok ? exposed.value : []
            return {
              ...base,
              linkState: status.ok ? (status.value.linkState ?? null) : null,
              exposedDeviceCount: status.ok
                ? (status.value.exposedDeviceCount ?? exposedRows.length)
                : exposedRows.length,
              error: status.ok ? (status.value.error ?? null) : status.reason,
              devices: exposedRows.map((e) => ({
                deviceId: Number(e.deviceId),
                name: names.get(Number(e.deviceId)) ?? String(e.deviceId),
                ...(e.exposedName !== undefined ? { exposedAs: e.exposedName } : {}),
              })),
              ...(exposed.ok ? {} : { devicesUnavailable: exposed.reason }),
            }
          }),
        )
        return {
          addonId,
          supportedKinds: kinds.ok ? kinds.value : null,
          instances: perInstance,
          ...(args.deviceId !== undefined
            ? {
                exposesThisDevice: perInstance.some((i) =>
                  i.devices.some((d) => d.deviceId === args.deviceId),
                ),
              }
            : {}),
          ...(instances.ok ? {} : { instancesUnavailable: instances.reason }),
        }
      }),
    )
    return {
      status: 'ok' as const,
      exporters: rows,
      note: 'Pairing details (QR, setup codes) are not shown here; open the exporter page in the admin UI to pair.',
      next: `Show or hide a device with ${EXPORT_SET_TOOL}, naming the instance.`,
      ...(devices.ok ? {} : { devicesUnavailable: devices.reason }),
    }
  })
}

export interface ExportSetArgs {
  readonly addonId: string
  /** The instance to change. Without it the dry run lists the candidates and mints no token. */
  readonly instanceId?: string
  readonly deviceId: number
  readonly exposed: boolean
}

type InstanceChoice =
  | { readonly ok: true; readonly instanceId: string; readonly name: string }
  | { readonly ok: false; readonly problem: string }

/** The enabled instance a write names, checked against the hub right now (dry run and execute). */
async function chooseInstance(
  client: HubClient,
  args: ExportSetArgs & { readonly instanceId: string },
): Promise<InstanceChoice> {
  const instances = await readQuery(
    client,
    'deviceExport.listInstances',
    { addonId: args.addonId },
    InstancesSchema,
  )
  if (!instances.ok) return { ok: false, problem: instances.reason }
  const named = instances.value.find((i) => i.instanceId === args.instanceId)
  if (named === undefined) {
    return {
      ok: false,
      problem: `${args.addonId} has no instance "${args.instanceId}" (instances: ${instances.value.map((i) => i.instanceId).join(', ') || 'none'})`,
    }
  }
  if (named.enabled === false) {
    return { ok: false, problem: `instance "${args.instanceId}" of ${args.addonId} is disabled` }
  }
  return { ok: true, instanceId: named.instanceId, name: named.name ?? named.instanceId }
}

export function exportSetSpec(client: HubClient): GatedToolSpec<ExportSetArgs> {
  return {
    tool: EXPORT_SET_TOOL,
    async dryRun(args): Promise<DryRunOutcome> {
      const providers = await readProviders(client)
      if (!Array.isArray(providers)) {
        return {
          confirmable: false,
          describe: {
            problem: 'reason' in providers ? providers.reason : 'no providers',
          },
        }
      }
      if (!providers.includes(args.addonId)) {
        return {
          confirmable: false,
          describe: {
            problem: `${args.addonId} is not an exporter (exporters: ${providers.join(', ') || 'none'})`,
          },
        }
      }
      const devices = await readDevices(client)
      if (!devices.ok) return { confirmable: false, describe: { problem: devices.reason } }
      const device = devices.value.find((d) => d.id === args.deviceId)
      if (device === undefined)
        return {
          confirmable: false,
          describe: { problem: `device ${args.deviceId} is not on this hub` },
        }
      const kinds = await readQuery(
        client,
        'deviceExport.listSupportedDeviceKinds',
        { addonId: args.addonId },
        KindsSchema,
      )
      if (!kinds.ok) return { confirmable: false, describe: { problem: kinds.reason } }
      if (!kinds.value.includes(device.type)) {
        return {
          confirmable: false,
          describe: {
            problem: `${args.addonId} cannot show a ${device.type} ("${device.name}"); it supports: ${kinds.value.join(', ')}`,
          },
        }
      }
      // A token is bound to the arguments, so a write always names its instance: with none, the
      // dry run answers with the candidates and mints nothing, even for a sole instance (it
      // could be replaced before the second call).
      if (args.instanceId === undefined) {
        const candidates = await readQuery(
          client,
          'deviceExport.listInstances',
          { addonId: args.addonId },
          InstancesSchema,
        )
        if (!candidates.ok) {
          return { confirmable: false, describe: { problem: candidates.reason } }
        }
        return {
          confirmable: false,
          describe: {
            problem: `name the instance: call again with instanceId. Candidates for ${args.addonId}: ${
              candidates.value
                .filter((i) => i.enabled !== false)
                .map((i) => `${i.instanceId} (${i.name ?? i.instanceId})`)
                .join(', ') || 'none enabled'
            }`,
          },
        }
      }
      const target = await chooseInstance(client, { ...args, instanceId: args.instanceId })
      if (!target.ok) return { confirmable: false, describe: { problem: target.problem } }
      const exposed = await readQuery(
        client,
        'deviceExport.listExposedDevices',
        { addonId: args.addonId, instanceId: target.instanceId },
        ExposedSchema,
      )
      if (!exposed.ok) return { confirmable: false, describe: { problem: exposed.reason } }
      const now = exposed.value.some((e) => Number(e.deviceId) === args.deviceId)
      if (now === args.exposed) {
        return {
          confirmable: false,
          describe: {
            problem: `"${device.name}" is already ${now ? 'shown to' : 'hidden from'} ${args.addonId} (${target.name})`,
          },
        }
      }
      return {
        confirmable: true,
        describe: {
          action: args.exposed ? 'show device in export' : 'hide device from export',
          exporter: args.addonId,
          instance: target.name,
          instanceId: target.instanceId,
          device: device.name,
          deviceId: args.deviceId,
          before: now,
          after: args.exposed,
        },
      }
    },
    async execute(args) {
      if (args.instanceId === undefined) throw new Error('a write names its instance (instanceId)')
      const target = await chooseInstance(client, { ...args, instanceId: args.instanceId })
      if (!target.ok) throw new Error(target.problem)
      await client.call(
        'POST',
        args.exposed ? 'deviceExport.exposeDevice' : 'deviceExport.unexposeDevice',
        {
          addonId: args.addonId,
          instanceId: target.instanceId,
          deviceId: String(args.deviceId),
        },
      )
      return {
        exporter: args.addonId,
        instanceId: target.instanceId,
        deviceId: args.deviceId,
        exposed: args.exposed,
      }
    },
  }
}

export async function exportSet(
  ctx: McpContext,
  args: ExportSetArgs,
  confirmToken: string | undefined,
): Promise<AdminGatedResult> {
  return adminGated(ctx, exportSetSpec, args, confirmToken)
}

/** The Home Assistant guide: plain text, no hub access, nothing to leak. */
export const HA_GUIDE: readonly string[] = [
  'Showing Dominevo cameras in Home Assistant',
  '',
  '1. In Dominevo, open Integrations and enable the Home Assistant export (the exporter addon). configure_exports shows whether it is installed and linked, and configure_export_set chooses which devices it shows.',
  '2. Pair it from the exporter page in the admin UI. The pairing details are shown there only; this tool never prints them.',
  '3. In Home Assistant, the Dominevo integration appears under Settings > Devices & services once it is linked; add it and pick the cameras.',
  '',
  'Getting the Home Assistant side installed:',
  '- A custom integration is normally installed through HACS (Home Assistant Community Store): add the Dominevo repository as a custom repository, download it, restart Home Assistant, then add the integration.',
  '- How Dominevo is distributed through HACS may change (a custom repository today, possibly the default HACS list later). Check the current Home Assistant and HACS documentation for the exact steps before relying on the ones above.',
  '',
  'If a camera does not show up: confirm the exporter reports a linked state, the camera is shown to it, and Home Assistant can reach the hub address Dominevo advertises for app connections (Network page).',
]

export function registerExportTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    'configure_exports',
    'Read the exporters (Alexa, Google Home, Home Assistant, HomeKit, ONVIF): for each, its instances (id, name, enabled), the link state and count per instance and the devices each shows, plus the device kinds the exporter supports. Pairing codes are never shown. Writes nothing.',
    { deviceId: z.number().int().nonnegative().optional() },
    async ({ deviceId }): Promise<ToolTextResult> =>
      text(await readExports(ctx, deviceId !== undefined ? { deviceId } : {})),
  )
  server.tool(
    EXPORT_SET_TOOL,
    "Show or hide one device (a camera, a lock, a cover, a light, whatever the exporter supports) in ONE instance of an exporter, through the exporter's own cap. Name the instance with instanceId (from configure_exports); without it the call only lists the candidates. Two steps: call without confirm_token for a preview and a one-shot token, then call again with the SAME arguments and that token. Show the preview to the user and wait for their yes before confirming. Needs an admin `dominevo login` session.",
    {
      addonId: z.string().min(1),
      instanceId: z.string().min(1).optional(),
      deviceId: z.number().int().nonnegative(),
      exposed: z.boolean(),
      confirm_token: ConfirmTokenSchema,
    },
    async ({ addonId, instanceId, deviceId, exposed, confirm_token }): Promise<ToolTextResult> =>
      text(
        await exportSet(
          ctx,
          { addonId, ...(instanceId !== undefined ? { instanceId } : {}), deviceId, exposed },
          confirm_token,
        ),
      ),
  )
  server.tool(
    'configure_ha_guide',
    'Read-only guide for showing Dominevo cameras in Home Assistant, including the HACS route. Needs no hub.',
    {},
    async (): Promise<ToolTextResult> => text({ status: 'ok', guide: HA_GUIDE }),
  )
}
