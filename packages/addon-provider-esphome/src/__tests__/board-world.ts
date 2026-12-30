/**
 * One adopted board and as much of the kernel as a fold needs: a config change rebuilds the device
 * from its stored row, every register asks it for its forms and its rule, and `applyForm` / `unfold` do
 * what the core does to the row. The core's own half (the re-point, the pick) is specced in
 * `packages/system`, which an addon never imports.
 */
import {
  type ContainerFoldDeclaration,
  type ContainerFoldRecord,
  type DeviceForm,
  DeviceType,
} from '@dominevo/types'
import type { Entity } from 'esphome-client'
import { EspContainerDevice } from '../devices/esp-container-device.js'
import { toEspEntity } from '../esphome-client-link.js'
import type { EspEntity, EspServiceInfo, EspState } from '../esphome-link.js'
import { espLinkHub } from '../esphome-link-hub.js'
import { type LogLine, makeCtx } from './fake-ctx.js'
import { BOARD_INFO, FakeLink } from './fake-link.js'

export const BROKER = 'esp_forms'
export const BOARD_STABLE_ID = `esp:${BROKER}:board`

export const RELAY: Entity = { type: 'switch', key: 11, name: 'Relay', objectId: 'relay' }
export const SECOND: Entity = { type: 'switch', key: 12, name: 'Pump', objectId: 'pump' }
export const LAMP: Entity = { type: 'light', key: 13, name: 'Lamp', objectId: 'lamp' }
export const SHUTTER: Entity = {
  type: 'cover',
  key: 14,
  name: 'Shutter',
  objectId: 'shutter',
  supportsPosition: true,
  supportsStop: true,
}
/** A cover of a class that opens a way in. */
export const coverOfClass = (deviceClass: string): Entity => ({
  type: 'cover',
  key: 15,
  name: 'Big door',
  objectId: 'big_door',
  deviceClass,
})
export const GARAGE = coverOfClass('garage')
/** What a relay board usually lists beside its relay. */
export const REST: readonly Entity[] = [
  { type: 'switch', key: 21, name: 'Status LED', objectId: 'status_led', entityCategory: 1 },
  { type: 'sensor', key: 22, name: 'Temp', objectId: 'temp', deviceClass: 'temperature' },
  { type: 'sensor', key: 23, name: 'Power', objectId: 'power', deviceClass: 'power' },
  { type: 'binary_sensor', key: 24, name: 'Door', objectId: 'door', deviceClass: 'door' },
  { type: 'button', key: 25, name: 'Restart', objectId: 'restart' },
  { type: 'number', key: 26, name: 'Delay', objectId: 'delay' },
  { type: 'select', key: 27, name: 'Mode', objectId: 'mode' },
]
export const REST_KEYS = [
  'switch-status_led',
  'power-meter',
  'sensor-temp',
  'binary_sensor-door',
  'button-restart',
  'number-delay',
  'select-mode',
]
export const IR_SERVICE = {
  name: 'send_raw',
  key: 1,
  args: [{ name: 'command', type: 'int[]' as const }],
}

/** Entities as the wire library lists them, decoded by the adapter the addon uses. */
export function decoded(entities: readonly Entity[]): readonly EspEntity[] {
  return entities.map(toEspEntity).filter((e): e is EspEntity => e !== null)
}

export interface Registered {
  readonly fold: ContainerFoldDeclaration | null
  readonly forms: readonly DeviceForm[]
}

export interface BoardOptions {
  readonly unmapped?: readonly string[]
  readonly services?: readonly EspServiceInfo[]
  readonly states?: readonly EspState[]
  /** What the firmware calls the board. */
  readonly friendlyName?: string
  /** The MAC address the board reports; '' = it reports none. */
  readonly mac?: string
}

export class BoardWorld {
  type = DeviceType.Container
  config: Record<string, unknown> = {
    brokerId: BROKER,
    system: 'esphome',
    integrationId: 'int-1',
  }
  fold: ContainerFoldRecord | undefined
  /** The role on the row of the board. */
  role: string | null = null
  readonly registered: Registered[] = []
  readonly logs: LogLine[] = []
  /** The role the operator gave a child, by child key. */
  readonly childRoles = new Map<string, string>()
  /** The name the operator gave a child, by child key. */
  readonly childNames = new Map<string, string>()
  /** The name the operator gave the board. */
  name = 'Test'
  rolesReadable = true
  link: FakeLink | null = null
  providers = new Map<string, unknown>()
  /** The child rows the core keeps, also while the board is away: id by child key. */
  private readonly rows = new Map<string, number>()
  private nextRow = 0
  private current: EspContainerDevice | null = null

  get device(): EspContainerDevice {
    if (this.current === null) throw new Error('the board is not registered')
    return this.current
  }

  /** What the last register told the core. */
  get last(): Registered {
    const last = this.registered.at(-1)
    if (last === undefined) throw new Error('nothing registered')
    return last
  }

  get childKeys(): readonly string[] {
    return this.device.getAccessoryChildren().map((spec) => spec.stableIdSuffix)
  }

  /** Build the device from its row and register it, as a boot, a rebuild or a reload does. */
  async register(): Promise<void> {
    await this.current?.removeDevice()
    const { ctx, providers } = makeCtx(this.config, {
      type: this.type,
      name: this.name,
      stableId: BOARD_STABLE_ID,
      logs: this.logs,
      role: this.role,
      ...(this.fold === undefined ? {} : { fold: this.fold }),
      api: {
        deviceManager: {
          getChildren: {
            query: async () =>
              [...this.rows].map(([key, id]) => ({ id, stableId: `${BOARD_STABLE_ID}-${key}` })),
          },
          loadMeta: {
            query: async ({ deviceId }: { readonly deviceId: number }) => {
              if (!this.rolesReadable) throw new Error('the hub did not answer')
              if (deviceId === 7) return { name: this.name, location: null, role: this.role }
              const key = [...this.rows].find(([, id]) => id === deviceId)?.[0]
              if (key === undefined) return null
              return {
                name: this.childNames.get(key) ?? 'Part',
                location: null,
                role: this.childRoles.get(key) ?? null,
              }
            },
          },
        },
      },
      devices: {
        applyDerivedSpec: async (
          _id: number,
          derived: { readonly config?: Record<string, unknown> },
        ) => {
          // Through JSON, as the row store keeps it.
          this.config = JSON.parse(JSON.stringify({ ...this.config, ...derived.config }))
          await this.register()
        },
      },
    })
    this.providers = providers
    const device = new EspContainerDevice(ctx)
    this.current = device
    this.tell(device)
    device._kernelReprobe = () => this.probe(device)
    await this.probe(device)
    await device.onActivate()
  }

  private tell(device: EspContainerDevice): void {
    this.registered.push({ fold: device.getContainerFold(), forms: device.getContainerForms() })
  }

  /** As the kernel does: probe, register again, spawn the children. */
  private async probe(device: EspContainerDevice): Promise<void> {
    await device.onProbe()
    this.tell(device)
    for (const { stableIdSuffix } of device.getAccessoryChildren()) {
      if (!this.rows.has(stableIdSuffix)) this.rows.set(stableIdSuffix, 100 + this.nextRow++)
    }
  }

  /** The board answers with this entity list; a session that was open ends first. */
  async connect(entities: readonly EspEntity[], options: BoardOptions = {}): Promise<FakeLink> {
    const link = new FakeLink(entities, options.states ?? [])
    link.unmapped = options.unmapped ?? []
    link.services = options.services ?? []
    link.boardInfo = {
      ...BOARD_INFO,
      ...(options.mac === undefined ? {} : { macAddress: options.mac }),
      ...(options.friendlyName === undefined ? {} : { friendlyName: options.friendlyName }),
    }
    this.link = link
    espLinkHub.attach(BROKER, link)
    if (this.current !== null) {
      // As the addon does on a connect: every device of the board, then its container.
      this.current.markOnline(true)
      this.current.onBoardConnected()
      await this.current.reconcileBoard()
    }
    return link
  }

  disconnect(): void {
    espLinkHub.detach(BROKER)
    this.current?.markOnline(false)
  }

  /** The core applied this form: the child is gone, its role is the device's, the device is built again. */
  async applyForm(key: string): Promise<void> {
    const form = this.last.forms.find((candidate) => candidate.key === key)
    if (form === undefined) throw new Error(`the board does not list ${key}`)
    const child = this.device.getAccessoryChildren().find((spec) => spec.stableIdSuffix === key)
    this.role = this.childRoles.get(key) ?? child?.meta.role ?? null
    this.rows.delete(key)
    this.type = form.type
    this.fold = { type: form.type, primaryChildKey: key, appliedAt: 1 }
    await this.register()
  }

  /** The core went back to the container. */
  async unfold(): Promise<void> {
    this.type = DeviceType.Container
    this.fold = undefined
    this.role = null
    await this.register()
  }

  async stop(): Promise<void> {
    await this.current?.removeDevice()
    this.current = null
    espLinkHub.clear()
  }
}
