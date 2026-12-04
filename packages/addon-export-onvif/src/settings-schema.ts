/**
 * Records of the ONVIF exporter.
 *
 * - `instances`: one row per export target (an NVR, a Protect console). The password is a
 *   declared secret (keychain, never env/argv).
 * - `endpoints`: one row per (instance, device) holding the identity the NVR adopts — port, IP,
 *   MAC, uuid, serial. Allocated once and kept: an unexposed device keeps its row so a later
 *   re-expose brings back the SAME endpoint; only a removed device or a deleted instance drops it.
 */
import { type ConfigUISchema, defineEntryKind, entryBody } from '@dominevo/types'
import { z } from 'zod'

export const ONVIF_ADDON_ID = 'export-onvif'
export const ONVIF_INSTANCE_KIND = 'onvif-nvr'
export const ONVIF_INSTANCE_PREFIX = 'onvif_'
export const DEFAULT_BASE_PORT = 8100
/** The RTSP front of a camera listens this far above its ONVIF port in port mode. */
export const RTSP_PORT_OFFSET = 1000
/** The port a camera's own IP answers ONVIF on in macvlan mode. */
export const MACVLAN_ONVIF_PORT = 8000
/** The port a camera's own IP answers RTSP on in macvlan mode. */
export const MACVLAN_RTSP_PORT = 554

export const AddressingSchema = z.enum(['port', 'macvlan'])
export type Addressing = z.infer<typeof AddressingSchema>

export const OnvifInstancesKind = defineEntryKind('instances', {
  title: 'ONVIF export targets',
  schema: entryBody({
    username: z.string().optional(),
    password: z.string().optional().meta({ secret: true }),
    addressing: AddressingSchema.optional(),
    basePort: z.number().int().min(1024).max(60000).optional(),
    /** Macvlan mode only. Flat on purpose: the instance form is a flat field list. */
    macvlanParent: z.string().optional(),
    macvlanSubnet: z.string().optional(),
    macvlanGateway: z.string().optional(),
    macvlanIpRangeStart: z.string().optional(),
  }),
  writeTrigger: 'an operator adds, edits, switches or deletes an ONVIF export target',
})
export type OnvifInstanceBody = z.infer<typeof OnvifInstancesKind.schema>

export const OnvifEndpointsKind = defineEntryKind('endpoints', {
  title: 'ONVIF device endpoints',
  schema: z.object({
    name: z.string().min(1),
    instanceId: z.string().min(1),
    deviceId: z.number().int().positive(),
    port: z.number().int().positive(),
    ip: z.string().optional(),
    mac: z.string(),
    uuid: z.string(),
    serial: z.string(),
    exposed: z.boolean(),
  }),
  writeTrigger: 'a camera is exposed to, or unexposed from, an ONVIF target',
})
export type OnvifEndpointBody = z.infer<typeof OnvifEndpointsKind.schema>

export const OnvifRecordKinds = {
  instances: OnvifInstancesKind,
  endpoints: OnvifEndpointsKind,
} as const

export function endpointKey(instanceId: string, deviceId: number): string {
  return `${instanceId}:${deviceId}`
}

/** The next free minted instance id (`onvif_001`, `onvif_002`, ...). */
export function nextInstanceId(existing: Iterable<string>): string {
  let highest = 0
  for (const id of existing) {
    if (!id.startsWith(ONVIF_INSTANCE_PREFIX)) continue
    const n = Number(id.slice(ONVIF_INSTANCE_PREFIX.length))
    if (Number.isInteger(n) && n > highest) highest = n
  }
  return ONVIF_INSTANCE_PREFIX + String(highest + 1).padStart(3, '0')
}

export function addressingOf(body: OnvifInstanceBody): Addressing {
  return body.addressing ?? 'port'
}

/** The instance form: credentials, addressing mode and, for macvlan, the network it lives on. */
export function buildInstanceForm(): ConfigUISchema {
  return {
    sections: [
      {
        id: 'connection',
        title: 'ONVIF target',
        titleKey: 'export-onvif:instanceForm.s_connection.title',
        description:
          'Each exposed camera appears as its own ONVIF device. Add the address shown in the Export panel to the NVR, with the credentials below.',
        descriptionKey: 'export-onvif:instanceForm.s_connection.description',
        columns: 1,
        fields: [
          {
            type: 'text',
            key: 'name',
            label: 'Name',
            labelKey: 'export-onvif:instanceForm.s_connection.name.label',
          },
          {
            type: 'text',
            key: 'username',
            label: 'Username',
            labelKey: 'export-onvif:instanceForm.s_connection.username.label',
          },
          {
            type: 'password',
            key: 'password',
            label: 'Password',
            labelKey: 'export-onvif:instanceForm.s_connection.password.label',
            showToggle: true,
          },
          {
            type: 'select',
            key: 'addressing',
            label: 'Addressing',
            labelKey: 'export-onvif:instanceForm.s_connection.addressing.label',
            description:
              'Port: every camera answers on this hub at its own port. Macvlan: every camera gets its own IP and MAC through a helper container (needs the Docker socket mounted).',
            descriptionKey: 'export-onvif:instanceForm.s_connection.addressing.description',
            options: [
              {
                value: 'port',
                label: 'One IP, one port per camera',
                labelKey: 'export-onvif:instanceForm.s_connection.addressing.o_port.label',
              },
              {
                value: 'macvlan',
                label: 'One IP and MAC per camera (macvlan)',
                labelKey: 'export-onvif:instanceForm.s_connection.addressing.o_macvlan.label',
              },
            ],
          },
          {
            type: 'number',
            key: 'basePort',
            label: 'First port',
            labelKey: 'export-onvif:instanceForm.s_connection.basePort.label',
            description:
              'Cameras take the next free port from here (default 8100). Each camera also uses its port plus 1000 for RTSP.',
            descriptionKey: 'export-onvif:instanceForm.s_connection.basePort.description',
          },
        ],
      },
      {
        id: 'macvlan',
        title: 'Macvlan network',
        titleKey: 'export-onvif:instanceForm.s_macvlan.title',
        description: 'Used only when addressing is macvlan.',
        descriptionKey: 'export-onvif:instanceForm.s_macvlan.description',
        columns: 1,
        fields: [
          {
            type: 'text',
            key: 'macvlanParent',
            label: 'Parent interface',
            labelKey: 'export-onvif:instanceForm.s_macvlan.macvlanParent.label',
          },
          {
            type: 'text',
            key: 'macvlanSubnet',
            label: 'Subnet (CIDR)',
            labelKey: 'export-onvif:instanceForm.s_macvlan.macvlanSubnet.label',
          },
          {
            type: 'text',
            key: 'macvlanGateway',
            label: 'Gateway',
            labelKey: 'export-onvif:instanceForm.s_macvlan.macvlanGateway.label',
          },
          {
            type: 'text',
            key: 'macvlanIpRangeStart',
            label: 'First camera IP',
            labelKey: 'export-onvif:instanceForm.s_macvlan.macvlanIpRangeStart.label',
          },
        ],
      },
    ],
  }
}
