/**
 * One writable enum expose of a Zigbee device (a knob's `operation_mode`) as a child `Control`
 * device of kind `select`, spawned by the device it belongs to. Its value is the property the
 * server pushes with the device's state (D224: nothing is polled); `setValue` publishes
 * `<friendly_name>/set {property: value}` through the server, and a value the expose never listed
 * is refused by name.
 */
import {
  BaseDevice,
  type ControlSetValueInput,
  type ControlStatus,
  controlCapability,
  type DeviceContext,
  type DeviceFeature,
  type InferNativeProvider,
  selectNavigationMethods,
} from '@dominevo/types'
import type { Z2mConnection } from './z2m-client.js'
import { zigbeeSelectSchema } from './z2m-device-config.js'
import { planZ2mDevice } from './z2m-exposes.js'
import { z2mHub } from './z2m-hub.js'
import type { Z2mDevice, Z2mState } from './z2m-protocol.js'

export class ZigbeeSelectDevice extends BaseDevice<typeof zigbeeSelectSchema> {
  readonly features: readonly DeviceFeature[] = []

  private readonly integrationId: string
  private readonly ieee: string
  private readonly property: string
  private options: readonly string[]
  private linkOnline = false
  private bridgeOnline: boolean | null = null
  private unsubs: Array<() => void> = []

  constructor(ctx: DeviceContext) {
    super(ctx, zigbeeSelectSchema, { type: ctx.deviceMeta.type })
    const values = this.config.values
    this.integrationId = values.integrationId
    this.ieee = values.ieee
    this.property = values.property
    this.options = values.options
    const getStatus = async (): Promise<ControlStatus> =>
      this.getCapSlice(controlCapability) ?? this.statusOf('', 0)
    const setValue = async ({ control }: { control: ControlSetValueInput }): Promise<void> => {
      await this.write(control)
    }
    const provider: InferNativeProvider<typeof controlCapability> = {
      getStatus,
      setValue,
      ...selectNavigationMethods(getStatus, (value) => this.write({ kind: 'select', value })),
    }
    this.ctx.registerNativeCap(controlCapability, provider)
    this.setCapSlice(controlCapability, this.statusOf('', 0))
  }

  private statusOf(value: string, lastChangedAt: number): ControlStatus {
    return { kind: 'select', value, options: [...this.options], lastChangedAt }
  }

  /** Publish one value; a control that is not a select, or a value outside the options, is refused. */
  private async write(control: ControlSetValueInput): Promise<void> {
    if (control.kind !== 'select') {
      throw new Error(`zigbee2mqtt: ${this.property} is a select, not a ${control.kind} control`)
    }
    const { value } = control
    if (!this.options.includes(value)) {
      throw new Error(
        `zigbee2mqtt: "${value}" is not an option of ${this.property} (options: ${this.options.join(', ')})`,
      )
    }
    const session = z2mHub.session(this.integrationId)
    if (session === null) throw new Error('zigbee2mqtt: this integration has no connection')
    session.command(this.ieee, { [this.property]: value })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.markOnline(false)
    this.unsubs.forEach((unsub) => unsub())
    this.unsubs = [
      z2mHub.subscribeLink(this.integrationId, {
        connection: (state: Z2mConnection) => {
          this.linkOnline = state === 'online'
          this.syncOnline()
        },
        bridge: (_info, online) => {
          this.bridgeOnline = online
          this.syncOnline()
        },
        devices: () => {},
      }),
      z2mHub.subscribeDevice(this.integrationId, this.ieee, {
        device: (entry) => this.onEntry(entry),
        state: (state) => this.onState(state),
        availability: () => {},
      }),
    ]
  }

  /** The live listing is the truth for the options: a firmware that adds a value adds it here. */
  private onEntry(entry: Z2mDevice | null): void {
    const exposes = entry?.definition?.exposes
    if (exposes === undefined) return
    const live = planZ2mDevice(exposes)?.selects.find((s) => s.property === this.property)
    if (live === undefined || JSON.stringify(live.options) === JSON.stringify(this.options)) return
    this.options = live.options
    const current = this.getCapSlice(controlCapability)
    const held = typeof current?.value === 'string' ? current.value : ''
    this.setCapSlice(controlCapability, this.statusOf(held, Date.now()))
  }

  private onState(state: Z2mState): void {
    const raw = state[this.property]
    if (typeof raw !== 'string') return
    const current = this.getCapSlice(controlCapability)
    if (current?.value === raw) return
    this.setCapSlice(controlCapability, this.statusOf(raw, Date.now()))
  }

  private syncOnline(): void {
    this.markOnline(this.linkOnline && this.bridgeOnline !== false)
  }

  override async removeDevice(): Promise<void> {
    this.unsubs.forEach((unsub) => unsub())
    this.unsubs = []
    await super.removeDevice()
  }
}
