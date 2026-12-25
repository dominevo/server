/**
 * Management of a Zigbee2MQTT server as integration custom actions: permit join (timed), rename,
 * remove (with a force option) and a bridge restart. Each one is a `bridge/request/*` the server
 * answers with `status: ok | error`; a refusal reaches the button as the server's own reason.
 * Every action is `auth: 'admin'`: they change the network.
 */
import {
  type AddonPeerBytes,
  customAction,
  defineCustomActions,
  PeerBytesTicketSchema,
} from '@dominevo/types'
import { z } from 'zod'
import type { IScopedLogger } from '@dominevo/types'
import {
  requestPermitJoin,
  requestReason,
  sendRename,
  Z2M_PERMIT_JOIN_DEFAULT_S,
  Z2M_PERMIT_JOIN_MAX_S,
} from './z2m-join.js'
import { type Delay, realDelay, startFirmwareUpdate } from './z2m-firmware.js'
import type { Z2mHub } from './z2m-hub.js'
import type { Z2mNodeRemoval } from './z2m-remove.js'
import {
  type Z2mDevice,
  Z2mBackupSchema,
  Z2mHealthSchema,
  Z2mOtaCheckSchema,
  Z2mUpdateStateSchema,
} from './z2m-protocol.js'
import type { Z2mSession } from './z2m-session.js'

export { Z2M_PERMIT_JOIN_DEFAULT_S, Z2M_PERMIT_JOIN_MAX_S }

/** Which integration an action is for; a caller that sends none acts on the only open one. */
const Target = z.object({ instanceId: z.string().optional() })

const Done = z.object({ message: z.string() })

const DeviceUpdate = z.object({
  device: z.string(),
  deviceId: z.number().nullable(),
  state: z.enum(['available', 'updating', 'idle', 'scheduled']),
  progress: z.number().nullable(),
  remainingS: z.number().nullable(),
  installedVersion: z.number().nullable(),
  latestVersion: z.number().nullable(),
})
export type DeviceUpdate = z.infer<typeof DeviceUpdate>

const BindInput = Target.extend({
  /** A friendly name or IEEE address, with an optional `/endpoint`. */
  from: z.string(),
  to: z.string(),
  /** Cluster names to bind; absent = every cluster the two ends share. */
  clusters: z.array(z.string()).optional(),
})

/** A refused or failed management action: which one, and the server's own reason. */
interface LineTags {
  readonly tags: { readonly deviceId: number } | undefined
  /** Meta that names why a line carries no deviceId; empty when it does. */
  readonly why: { readonly noDeviceId?: string }
}

export class Z2mActionError extends Error {
  constructor(
    readonly action: string,
    readonly reason: string,
  ) {
    super(reason)
    this.name = 'Z2mActionError'
  }
}

export const zigbeeZ2mActions = defineCustomActions({
  /** Open the network for new devices for `seconds` (1 to 254); `0` closes it again. */
  permitJoin: customAction(
    Target.extend({ seconds: z.union([z.number(), z.string()]).optional() }),
    z.object({ message: z.string(), seconds: z.number() }),
    { kind: 'mutation', auth: 'admin' },
  ),
  /** `rename` is `current name -> new name`: one prompt on the button carries both. */
  renameDevice: customAction(
    Target.extend({
      rename: z.string(),
      /** Also rename the Home Assistant entities (default: no). */
      alsoHomeAssistant: z.boolean().optional(),
    }),
    Done,
    { kind: 'mutation', auth: 'admin' },
  ),
  /**
   * `device` is a friendly name or an IEEE address; `force` removes it although it does not answer.
   * The Dominevo device is deleted with it.
   */
  removeDevice: customAction(
    Target.extend({
      device: z.string(),
      force: z.boolean().optional(),
      /** Keep the device from joining again. */
      block: z.boolean().optional(),
    }),
    Done,
    { kind: 'mutation', auth: 'admin' },
  ),
  /** Interview the device again (the server asks it what it is); a battery device must be awake. */
  interviewDevice: customAction(Target.extend({ device: z.string() }), Done, {
    kind: 'mutation',
    auth: 'admin',
  }),
  /** Re-run the server's configuration of one device (reporting, bindings). */
  configureDevice: customAction(Target.extend({ device: z.string() }), Done, {
    kind: 'mutation',
    auth: 'admin',
  }),
  bindDevice: customAction(BindInput, Done, { kind: 'mutation', auth: 'admin' }),
  unbindDevice: customAction(BindInput, Done, { kind: 'mutation', auth: 'admin' }),
  /** The network backup, offered once through peer bytes: `ticket` is a one-shot handle on the zip. */
  backupNetwork: customAction(
    Target.optional(),
    z.object({ message: z.string(), bytes: z.number(), ticket: PeerBytesTicketSchema }),
    { kind: 'mutation', auth: 'admin' },
  ),
  healthCheck: customAction(
    Target.optional(),
    z.object({ message: z.string(), healthy: z.boolean() }),
    { kind: 'mutation', auth: 'admin' },
  ),
  restartBridge: customAction(Target.optional(), Done, { kind: 'mutation', auth: 'admin' }),
  /** Ask the server whether a firmware image is available for one device (it may contact the device). */
  checkDeviceUpdate: customAction(
    Target.extend({ device: z.string() }),
    z.object({ message: z.string(), updateAvailable: z.boolean() }),
    { kind: 'mutation', auth: 'admin' },
  ),
  /** Start the firmware update of one device. It runs for minutes: this answers once it is accepted. */
  updateDevice: customAction(Target.extend({ device: z.string() }), Done, {
    kind: 'mutation',
    auth: 'admin',
  }),
  /** Where each device's firmware stands, from the `update` block the server pushes with its state. */
  deviceUpdates: customAction(Target.optional(), z.object({ devices: z.array(DeviceUpdate) }), {
    kind: 'query',
    auth: 'admin',
  }),
})

export interface PermitJoinWindow {
  readonly seconds: number
}

/** A window in seconds from a button prompt (text) or a caller (number); refuses what the server would. */
export function parsePermitJoinSeconds(raw: number | string | undefined): number {
  if (raw === undefined || raw === '') return Z2M_PERMIT_JOIN_DEFAULT_S
  const seconds = typeof raw === 'number' ? raw : Number(raw.trim())
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > Z2M_PERMIT_JOIN_MAX_S) {
    throw new Error(
      `permit join takes a whole number of seconds from 0 to ${Z2M_PERMIT_JOIN_MAX_S}`,
    )
  }
  return seconds
}

export interface Rename {
  readonly from: string
  readonly to: string
}

const RENAME_SEPARATOR = '->'

export function parseRename(text: string): Rename {
  const at = text.indexOf(RENAME_SEPARATOR)
  const from = at < 0 ? '' : text.slice(0, at).trim()
  const to = at < 0 ? '' : text.slice(at + RENAME_SEPARATOR.length).trim()
  if (from === '' || to === '') throw new Error('write the rename as: current name -> new name')
  return { from, to }
}

export type Z2mActionInput = z.input<typeof Target> | undefined

/** What each action does, reading the sessions through the hub. */
export class Z2mManagement {
  constructor(
    private readonly hub: Z2mHub,
    private readonly logger: IScopedLogger,
    private readonly removal: Z2mNodeRemoval,
    private readonly delay: Delay = realDelay,
    private readonly now: () => number = Date.now,
    private readonly peerBytes: Pick<AddonPeerBytes, 'offerBuffer'> | undefined = undefined,
  ) {}

  private sessionOf(input: Z2mActionInput): Z2mSession {
    const id = input?.instanceId
    if (id !== undefined) {
      const session = this.hub.session(id)
      if (session === null) throw new Error('this Zigbee2MQTT integration has no open connection')
      return session
    }
    const open = this.hub.sessionIds()
    const only = open.length === 1 ? open[0] : undefined
    const session = only === undefined ? null : this.hub.session(only)
    if (session === null) {
      throw new Error(
        open.length === 0
          ? 'no Zigbee2MQTT integration is connected'
          : 'several Zigbee2MQTT integrations are connected: say which one',
      )
    }
    return session
  }

  async permitJoin(input: z.input<typeof Target> & { seconds?: number | string }) {
    const seconds = parsePermitJoinSeconds(input.seconds)
    await requestPermitJoin(this.hub, this.sessionOf(input), { seconds }, this.now)
    return {
      seconds,
      message: seconds === 0 ? 'Joining is closed.' : `Joining is open for ${seconds} s.`,
    }
  }

  async renameDevice(
    input: z.input<typeof Target> & { rename: string; alsoHomeAssistant?: boolean },
  ) {
    const { from, to } = parseRename(input.rename)
    await sendRename(this.sessionOf(input), {
      from,
      to,
      alsoHomeAssistant: input.alsoHomeAssistant === true,
    })
    return { message: `Renamed ${from} to ${to}.` }
  }

  async removeDevice(
    input: z.input<typeof Target> & { device: string; force?: boolean; block?: boolean },
  ) {
    const device = input.device.trim()
    if (device === '') throw new Error('name the device to remove')
    const force = input.force === true
    const session = this.sessionOf(input)
    const outcome = await this.removal.remove(session, {
      id: device,
      force,
      block: input.block === true,
    })
    if (outcome.kind === 'unknown') {
      throw new Error(`Zigbee2MQTT does not list a device named ${device}`)
    }
    if (outcome.kind === 'refused') throw new Error(outcome.error)
    if (outcome.kind === 'not-deleted') {
      throw new Error(`${outcome.error}. To try again, remove ${outcome.ieee}.`)
    }
    return { message: force ? `Removed ${device} (forced).` : `Removed ${device}.` }
  }

  async restartBridge(input: Z2mActionInput) {
    await this.sessionOf(input).request('bridge/request/restart', {})
    return { message: 'Zigbee2MQTT is restarting; devices reconnect on their own.' }
  }

  private findDevice(session: Z2mSession, name: string): Z2mDevice | null {
    const wanted = name.trim()
    for (const device of session.deviceTable().values()) {
      if (device.friendly_name === wanted || device.ieee_address === wanted) return device
    }
    return null
  }

  /** The table entry named by a friendly name or an IEEE address. */
  private deviceNamed(session: Z2mSession, name: string): Z2mDevice {
    const wanted = name.trim()
    if (wanted === '') throw new Error('name the device')
    const device = this.findDevice(session, wanted)
    if (device === null) throw new Error(`Zigbee2MQTT does not list a device named ${wanted}`)
    return device
  }

  /**
   * The device tag of a line: the device itself, else the integration's Gateway. Only before the
   * first bridge/info has bound the Gateway is there none; the line then says so by name.
   */
  private tagsOf(session: Z2mSession, ieee: string | null): LineTags {
    const tags = this.hub.tagsFor(session.integrationId, ieee)
    return tags === null
      ? { tags: undefined, why: { noDeviceId: 'the Gateway is not bound yet' } }
      : { tags, why: {} }
  }

  /** One management request: logged with the device tag, a refusal is a typed error with the server's reason. */
  private async call(
    action: string,
    session: Z2mSession,
    topic: string,
    payload: Readonly<Record<string, unknown>>,
    ieee: string | null,
  ): Promise<unknown> {
    const { tags, why } = this.tagsOf(session, ieee)
    try {
      const data = await session.request(`bridge/request/${topic}`, payload)
      this.logger.info(`zigbee2mqtt: ${action} done`, { tags, meta: why })
      return data
    } catch (err: unknown) {
      const reason = requestReason(err)
      this.logger.warn(`zigbee2mqtt: ${action} refused`, { tags, meta: { reason, ...why } })
      throw new Z2mActionError(action, reason)
    }
  }

  async interviewDevice(input: z.input<typeof Target> & { device: string }) {
    const session = this.sessionOf(input)
    const device = this.deviceNamed(session, input.device)
    await this.call(
      'interviewDevice',
      session,
      'device/interview',
      { id: device.ieee_address },
      device.ieee_address,
    )
    return { message: `${device.friendly_name} is being interviewed again.` }
  }

  async configureDevice(input: z.input<typeof Target> & { device: string }) {
    const session = this.sessionOf(input)
    const device = this.deviceNamed(session, input.device)
    await this.call(
      'configureDevice',
      session,
      'device/configure',
      { id: device.ieee_address },
      device.ieee_address,
    )
    return { message: `${device.friendly_name} was configured again.` }
  }

  private async bindOrUnbind(
    action: 'bindDevice' | 'unbindDevice',
    input: z.input<typeof BindInput>,
  ) {
    const from = input.from.trim()
    const to = input.to.trim()
    if (from === '' || to === '') throw new Error('name both ends of the binding')
    const session = this.sessionOf(input)
    const topic = action === 'bindDevice' ? 'device/bind' : 'device/unbind'
    const clusters = input.clusters ?? []
    const source = this.findDevice(session, from.split('/')[0] ?? from)
    await this.call(
      action,
      session,
      topic,
      { from, to, ...(clusters.length === 0 ? {} : { clusters }) },
      source?.ieee_address ?? null,
    )
    const verb = action === 'bindDevice' ? 'Bound' : 'Unbound'
    return { message: `${verb} ${from} and ${to}.` }
  }

  bindDevice(input: z.input<typeof BindInput>) {
    return this.bindOrUnbind('bindDevice', input)
  }

  unbindDevice(input: z.input<typeof BindInput>) {
    return this.bindOrUnbind('unbindDevice', input)
  }

  async backupNetwork(input: Z2mActionInput) {
    const peerBytes = this.peerBytes
    if (peerBytes === undefined) {
      throw new Z2mActionError('backupNetwork', 'this node has no peer-bytes transport wired')
    }
    const session = this.sessionOf(input)
    const data = await this.call('backupNetwork', session, 'backup', {}, null)
    const zip = Z2mBackupSchema.safeParse(data)
    if (!zip.success) throw new Z2mActionError('backupNetwork', 'Zigbee2MQTT returned no backup')
    const bytes = Buffer.from(zip.data.zip, 'base64')
    const offered = await peerBytes.offerBuffer({
      bytes,
      contentType: 'application/zip',
      label: 'zigbee2mqtt-backup',
    })
    if (offered.kind === 'refused') {
      throw new Z2mActionError('backupNetwork', `${offered.code}: ${offered.detail}`)
    }
    return {
      message: `The backup (${bytes.byteLength} bytes) is ready to take once.`,
      bytes: bytes.byteLength,
      ticket: offered.ticket,
    }
  }

  async healthCheck(input: Z2mActionInput) {
    const session = this.sessionOf(input)
    const data = await this.call('healthCheck', session, 'health_check', {}, null)
    const parsed = Z2mHealthSchema.safeParse(data)
    if (!parsed.success)
      throw new Z2mActionError(
        'healthCheck',
        'Zigbee2MQTT answered the health check in an unknown shape',
      )
    return {
      healthy: parsed.data.healthy,
      message: parsed.data.healthy
        ? 'Zigbee2MQTT reports it is healthy.'
        : 'Zigbee2MQTT reports it is NOT healthy.',
    }
  }

  async checkDeviceUpdate(input: z.input<typeof Target> & { device: string }) {
    const session = this.sessionOf(input)
    const device = this.deviceNamed(session, input.device)
    const data = await session.request('bridge/request/device/ota_update/check', {
      id: device.ieee_address,
    })
    const parsed = Z2mOtaCheckSchema.safeParse(data)
    if (!parsed.success)
      throw new Error('Zigbee2MQTT answered the update check in an unknown shape')
    const updateAvailable = parsed.data.update_available
    return {
      updateAvailable,
      message: updateAvailable
        ? `A firmware update is available for ${device.friendly_name}.`
        : `${device.friendly_name} is up to date.`,
    }
  }

  async updateDevice(input: z.input<typeof Target> & { device: string }) {
    const session = this.sessionOf(input)
    const device = this.deviceNamed(session, input.device)
    const { finished } = await startFirmwareUpdate(
      this.hub,
      session,
      { ieee: device.ieee_address, name: device.friendly_name },
      this.logger,
      this.delay,
    )
    return {
      message: finished
        ? `${device.friendly_name} finished its firmware update.`
        : `Firmware update of ${device.friendly_name} started. Follow it under the device updates; do not power the device off.`,
    }
  }

  deviceUpdates(input: Z2mActionInput): { devices: DeviceUpdate[] } {
    const session = this.sessionOf(input)
    const integrationId = session.integrationId
    const devices: DeviceUpdate[] = []
    for (const device of session.deviceTable().values()) {
      const block = session.stateOf(device.ieee_address)?.['update']
      const parsed = Z2mUpdateStateSchema.safeParse(block)
      if (!parsed.success) continue
      devices.push({
        device: device.friendly_name,
        deviceId: this.hub.deviceIdOf(integrationId, device.ieee_address),
        state: parsed.data.state,
        progress: parsed.data.progress ?? null,
        remainingS: parsed.data.remaining ?? null,
        installedVersion: parsed.data.installed_version ?? null,
        latestVersion: parsed.data.latest_version ?? null,
      })
    }
    return { devices }
  }
}

export type ZigbeeZ2mActions = typeof zigbeeZ2mActions
