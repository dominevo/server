/**
 * The authorities behind the functions of ONE camera, over the hub's API (D62).
 *
 * A function switch stores nothing: `CameraSwitch.authority` names the store that already owned the
 * function, and this file reads that store and writes that store. The deprecated aggregate pair of
 * the orchestrator is not used (D113); the pure derivation in `@dominevo/types` decides, so a
 * function is offered, absent or unreadable by the same rule everywhere.
 */
import type { HubClient } from '@dominevo/develop'
import {
  type CameraSwitch,
  type CameraSwitchDerivationInput,
  type CameraSwitchId,
  deriveCameraSwitches,
  isWrapperBinding,
  PRIVACY_MASK_CAP_NAME,
} from '@dominevo/types'
import { z } from 'zod'
import { type Read, readQuery } from './ops-hub.js'

const DeviceSchema = z
  .looseObject({ name: z.string(), type: z.string(), disabled: z.boolean() })
  .nullable()
const BindingsSchema = z.looseObject({
  entries: z.array(
    z.looseObject({
      capName: z.string(),
      providerAddonId: z.string(),
      nativeAddonId: z.string(),
      collectionSource: z.boolean().optional(),
    }),
  ),
})
const BindableSchema = z.array(
  z.looseObject({ capName: z.string(), wrappers: z.array(z.string()) }),
)
/** Loose: the write sends the whole config back, so a field this CLI does not know survives. */
const RecordingSchema = z.looseObject({ enabled: z.boolean(), bands: z.array(z.unknown()) })
const MutesSchema = z.looseObject({ mutedDeviceIds: z.array(z.number()) })
const MaskOptionsSchema = z.looseObject({
  maxRegions: z.number(),
  supportedShapes: z.array(z.string()),
  supportsAudioMute: z.boolean(),
})
const MaskStatusSchema = z.looseObject({
  enabled: z.boolean().nullish(),
  regions: z.array(z.unknown()).nullish(),
  audioEnabled: z.boolean().nullish(),
})
const SourceSchema = z.looseObject({
  assignment: z.looseObject({ sourceNodeId: z.string().nullable() }),
})
const BrokerMuteSchema = z.looseObject({ muted: z.boolean() })

export interface CameraFunctionState {
  readonly name: string
  /** Every function the system has, in its stable order, offered here or not. */
  readonly switches: readonly CameraSwitch[]
  /** Why a function could not be read, by function. */
  readonly unread: ReadonlyMap<CameraSwitchId, string>
  readonly wrapperByCap: ReadonlyMap<string, string>
  readonly recording: z.infer<typeof RecordingSchema> | null
  /** The node that serves the camera's streams: its audio distribution is switched there. */
  readonly sourceNodeId: string | null
}

type Planes = Pick<CameraSwitchDerivationInput, 'deviceAudio' | 'privacyMask'>

async function readPlanes(
  client: HubClient,
  deviceId: number,
  disabled: boolean,
  capNames: Read<ReadonlySet<string>>,
): Promise<Planes & { readonly reason?: string }> {
  const unknown = { deviceAudio: null, privacyMask: null }
  // A camera that is switched off cannot be asked.
  if (disabled) return unknown
  if (!capNames.ok) return { ...unknown, reason: capNames.reason }
  const absent = {
    deviceAudio: { supported: false, enabled: null },
    privacyMask: { supported: false, configuredRegions: null, enabled: null },
  }
  if (!capNames.value.has(PRIVACY_MASK_CAP_NAME)) return absent
  const [options, status] = await Promise.all([
    readQuery(client, 'privacyMask.getOptions', { deviceId }, MaskOptionsSchema),
    readQuery(client, 'privacyMask.getStatus', { deviceId }, MaskStatusSchema),
  ])
  if (!options.ok) return { ...unknown, reason: options.reason }
  const now = status.ok ? status.value : null
  const { supportsAudioMute, maxRegions, supportedShapes } = options.value
  return {
    deviceAudio: supportsAudioMute
      ? { supported: true, enabled: now?.audioEnabled ?? null }
      : absent.deviceAudio,
    privacyMask:
      maxRegions > 0 && supportedShapes.length > 0
        ? {
            supported: true,
            configuredRegions: now?.regions?.length ?? null,
            enabled: now?.enabled ?? null,
          }
        : absent.privacyMask,
    reason: status.ok ? 'the camera did not report it' : status.reason,
  }
}

async function readBrokerAudio(client: HubClient, deviceId: number) {
  const source = await readQuery(
    client,
    'pipelineOrchestrator.getCameraStatus',
    { deviceId },
    SourceSchema,
  )
  if (!source.ok) return { sourceNodeId: null, muted: null, reason: source.reason }
  const nodeId = source.value.assignment.sourceNodeId
  if (nodeId === null) {
    return { sourceNodeId: null, muted: null, reason: 'no node serves its streams now' }
  }
  const mute = await readQuery(
    client,
    'streamBroker.getDeviceAudioMute',
    { deviceId, nodeId },
    BrokerMuteSchema,
  )
  return mute.ok
    ? { sourceNodeId: nodeId, muted: mute.value.muted }
    : { sourceNodeId: nodeId, muted: null, reason: mute.reason }
}

/** Every function of one camera from its own authority; one that did not answer blanks only itself. */
export async function readCameraFunctions(
  client: HubClient,
  deviceId: number,
): Promise<Read<CameraFunctionState>> {
  const device = await readQuery(client, 'deviceManager.getDevice', { deviceId }, DeviceSchema)
  if (!device.ok) return device
  if (device.value === null) return { ok: false, reason: `no such device: ${deviceId}` }
  const { name, type, disabled } = device.value
  if (type !== 'camera') {
    return { ok: false, reason: `"${name}" (${deviceId}) is not a camera: it is a ${type}` }
  }

  const [bindings, bindable, recording, mutes, broker] = await Promise.all([
    readQuery(client, 'deviceManager.getBindings', { deviceId }, BindingsSchema),
    readQuery(
      client,
      'deviceManager.listBindableCapsForDeviceType',
      { deviceType: type },
      BindableSchema,
    ),
    readQuery(client, 'recordingArchive.getDeviceConfig', { deviceId }, RecordingSchema),
    readQuery(client, 'notificationRules.listDeviceMutes', {}, MutesSchema),
    readBrokerAudio(client, deviceId),
  ])
  const planes = await readPlanes(
    client,
    deviceId,
    disabled,
    bindings.ok
      ? { ok: true, value: new Set(bindings.value.entries.map((e) => e.capName)) }
      : bindings,
  )
  const wrapped = bindings.ok ? bindings.value.entries.filter(isWrapperBinding) : []
  const offered = bindable.ok ? bindable.value.filter((b) => b.wrappers.length > 0) : []

  const switches = deriveCameraSwitches({
    deviceId,
    deviceDisabled: disabled,
    bindableCapNames: bindable.ok ? offered.map((b) => b.capName) : null,
    activeWrapperCapNames: bindings.ok ? wrapped.map((e) => e.capName) : null,
    recordingEnabled: recording.ok ? recording.value.enabled : null,
    notificationsMuted: mutes.ok ? mutes.value.mutedDeviceIds.includes(deviceId) : null,
    deviceAudio: planes.deviceAudio,
    privacyMask: planes.privacyMask,
    brokerAudio: broker.muted === null ? null : { muted: broker.muted },
  })

  const reasonFor = (s: CameraSwitch): string => {
    switch (s.authority.kind) {
      case 'wrapper-binding':
        return [bindings, bindable].flatMap((r) => (r.ok ? [] : [r.reason])).join('; ')
      case 'recording-config':
        return recording.ok ? '' : recording.reason
      case 'notification-mute':
        return mutes.ok ? '' : mutes.reason
      case 'camera-audio':
      case 'camera-mask':
        return planes.reason ?? ''
      case 'broker-audio-mute':
        return broker.reason ?? ''
      case 'device-disabled':
        return ''
    }
  }
  return {
    ok: true,
    value: {
      name,
      switches,
      unread: new Map(
        switches
          .filter((s) => s.unavailableReason === 'source-unreachable')
          .map((s) => [s.id, reasonFor(s)]),
      ),
      // The provider that serves the camera now goes first: switching off must reach that one.
      wrapperByCap: new Map([
        ...offered.map((b): [string, string] => [b.capName, b.wrappers[0] ?? '']),
        ...wrapped
          .filter((e) => e.providerAddonId !== '')
          .map((e): [string, string] => [e.capName, e.providerAddonId]),
      ]),
      recording: recording.ok ? recording.value : null,
      sourceNodeId: broker.sourceNodeId,
    },
  }
}

/** Switch one function on the store its `authority` names, and nowhere else. */
export async function writeCameraFunction(
  client: HubClient,
  deviceId: number,
  state: CameraFunctionState,
  target: CameraSwitch,
  enabled: boolean,
): Promise<void> {
  const { authority } = target
  const post = async (path: string, input: Record<string, unknown>): Promise<void> => {
    await client.call('POST', path, { deviceId, ...input })
  }
  switch (authority.kind) {
    case 'device-disabled':
      return post('deviceManager.setDisabled', { disabled: !enabled })
    case 'wrapper-binding': {
      const wrapperAddonId = state.wrapperByCap.get(authority.capName)
      if (wrapperAddonId === undefined) throw new Error(`nothing provides ${authority.capName}`)
      return post('deviceManager.setWrapperActive', {
        capName: authority.capName,
        wrapperAddonId,
        active: enabled,
      })
    }
    case 'recording-config':
      if (state.recording === null) throw new Error('the recording settings could not be read')
      // `enabled` only: the schedule is the operator's and comes back with the switch.
      return post('recordingArchive.setDeviceConfig', { config: { ...state.recording, enabled } })
    case 'notification-mute':
      return post('notificationRules.setDeviceMuted', { muted: !enabled })
    case 'camera-audio':
      return post('privacyMask.setAudioEnabled', { enabled })
    case 'camera-mask':
      // `enabled` only: the drawn zones stay on the camera.
      return post('privacyMask.setMask', { patch: { enabled } })
    case 'broker-audio-mute':
      if (state.sourceNodeId === null) throw new Error('no node serves the streams of this camera')
      return post('streamBroker.setDeviceAudioMute', {
        muted: !enabled,
        nodeId: state.sourceNodeId,
      })
  }
}
