/**
 * One adopted board and as much of the kernel as a fold needs: a config change rebuilds the device
 * from its stored row, every register asks it for its forms and its rule, and `fold` / `unfold` do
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
import { FakeLink } from './fake-link.js'

export const BROKER = 'esp_forms'
export const BOARD_STABLE_ID = `esp:${BROKER}:board`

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
}

export class BoardWorld {
  type = DeviceType.Container
  config: Record<string, unknown> = {
    brokerId: BROKER,
    system: 'esphome',
    integrationId: 'int-1',
  }
  fold: ContainerFoldRecord | undefined
  readonly registered: Registered[] = []
  readonly logs: LogLine[] = []
  /** The role the operator gave a child, by child key. */
  readonly childRoles = new Map<string, string>()
  rolesReadable = true
  link: FakeLink | null = null
  providers = new Map<string, unknown>()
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
      stableId: BOARD_STABLE_ID,
      logs: this.logs,
      ...(this.fold === undefined ? {} : { fold: this.fold }),
      api: {
        deviceManager: {
          loadMeta: {
            query: async ({ deviceId }: { readonly deviceId: number }) => {
              if (!this.rolesReadable) throw new Error('the hub did not answer')
              const key = this.childKeys[deviceId - 100]
              return { role: key === undefined ? null : (this.childRoles.get(key) ?? null) }
            },
          },
        },
      },
      devices: {
        getChildren: async () =>
          this.childKeys.map((key, i) => ({ id: 100 + i, stableId: `${BOARD_STABLE_ID}-${key}` })),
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
    this.registered.push({ fold: device.getContainerFold(), forms: device.getContainerForms() })
    await device.onActivate()
  }

  /** The board answers with this entity list; a session that was open ends first. */
  async connect(entities: readonly EspEntity[], options: BoardOptions = {}): Promise<FakeLink> {
    const link = new FakeLink(entities, options.states ?? [])
    link.unmapped = options.unmapped ?? []
    link.services = options.services ?? []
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

  /** The core applied this form: the child is gone and the device is built again. */
  async applyForm(key: string): Promise<void> {
    const form = this.last.forms.find((candidate) => candidate.key === key)
    if (form === undefined) throw new Error(`the board does not list ${key}`)
    this.type = form.type
    this.fold = { type: form.type, primaryChildKey: key, appliedAt: 1 }
    await this.register()
  }

  /** The core went back to the container. */
  async unfold(): Promise<void> {
    this.type = DeviceType.Container
    this.fold = undefined
    await this.register()
  }

  async stop(): Promise<void> {
    await this.current?.removeDevice()
    this.current = null
    espLinkHub.clear()
  }
}
