import { randomUUID } from 'node:crypto'
import {
  type AddonInitResult,
  BaseDeviceProvider,
  type ConfigUISchema,
  type CreateDeviceSpec,
  type DeviceConstructor,
  DeviceType,
  type IDevice,
  type IPersonalDeviceAppProvider,
  type PersonalDeviceRegisterInput,
  armRemovalReconcile,
  deviceRemovalHookCapability,
  personalDeviceAppCapability,
} from '@dominevo/types'
import { PersonalDevice } from './devices/personal-device.js'
import type { PersonalDeviceHandle, PersonalDevicePorts } from './personal-device-ports.js'
import { personalDeviceRegistry } from './personal-device-registry.js'
import { PersonalDeviceService } from './personal-device-service.js'
import { buildPersonalDeviceRemovalHook } from './removal-hook.js'

/**
 * Device provider of the phones, tablets, e-readers and watches the app registers for its
 * signed-in user. Devices are never created from the admin UI: the app registers them through
 * `personal-device-app`, as the caller's own session. Hub-only, one process, not grouped (D29).
 */
export class PersonalDevicesProviderAddon extends BaseDeviceProvider {
  protected readonly addonId = 'provider-personal-devices'
  protected readonly providerName = 'Personal devices'
  protected readonly deviceClasses: Partial<Record<DeviceType, DeviceConstructor<IDevice>>> = {
    [DeviceType.PersonalDevice]: PersonalDevice,
  }

  private service: PersonalDeviceService | null = null

  constructor() {
    super({})
  }

  protected override async onInitialize(): Promise<AddonInitResult> {
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())
    const service = new PersonalDeviceService(this.buildPorts())
    this.service = service
    const removalHook = buildPersonalDeviceRemovalHook(this.ctx.logger)
    const app: IPersonalDeviceAppProvider = {
      register: (input) => service.register(input),
      listMine: (input) => service.listMine(input),
      adopt: (input) => service.adopt(input),
      report: (input) => service.report(input),
      unregister: (input) => service.unregister(input),
    }
    return {
      providers: [
        ...regs,
        { capability: personalDeviceAppCapability, provider: app },
        { capability: deviceRemovalHookCapability, provider: removalHook },
      ],
    }
  }

  /** Catch up on deletions missed while this addon was down (D865) — tombstones only. */
  override async onHubReachable(): Promise<void> {
    await super.onHubReachable()
    // A registration that died between the create and the owner left a device nobody owns.
    // The sweep confirms after a pause: never block the hub-reachable hook on it.
    void this.service?.sweepUnowned().catch((err: unknown) => {
      this.ctx.logger.warn('personal device owner sweep failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    })
    const hook = buildPersonalDeviceRemovalHook(this.ctx.logger)
    this.ctx.addDisposer(
      armRemovalReconcile({
        api: this.ctx.api,
        logger: this.ctx.logger,
        remove: (input) => hook.onDeviceRemoved(input),
      }),
    )
  }

  protected override async onGetCreationSchema(): Promise<ConfigUISchema | null> {
    return null
  }

  override async supportsManualCreation(): Promise<boolean> {
    return false
  }

  protected override async onCreateDevice(): Promise<CreateDeviceSpec> {
    throw new Error('Personal devices are registered by the app, not created by hand')
  }

  private buildPorts(): PersonalDevicePorts {
    const devices = (): NonNullable<typeof this.ctx.kernel.devices> => {
      const kernelDevices = this.ctx.kernel.devices
      if (kernelDevices === undefined) throw new Error('provider-personal-devices: no device api')
      return kernelDevices
    }
    return {
      logger: this.ctx.logger,
      handles: () => personalDeviceRegistry.all(),
      handle: (deviceId): PersonalDeviceHandle | null => personalDeviceRegistry.device(deviceId),
      createDevice: async (input: PersonalDeviceRegisterInput, userId: string) => {
        const created = await devices().create(
          `personal-${randomUUID()}`,
          PersonalDevice,
          {
            installationId: input.installationId,
            userId,
            kind: input.kind,
            model: input.model,
            osName: input.osName,
            osVersion: input.osVersion,
            appVersion: input.appVersion,
          },
          null,
          { type: DeviceType.PersonalDevice, name: input.name },
        )
        return created
      },
      ownerOf: async (deviceId) => {
        const info = await this.ctx.api.deviceManager.getDevice.query({ deviceId })
        return info?.ownerUserId ?? null
      },
      ownerState: async (deviceId) => {
        const info = await this.ctx.api.deviceManager.getDevice.query({ deviceId })
        if (info === null) return { kind: 'unknown' }
        return info.ownerUserId === undefined || info.ownerUserId === null
          ? { kind: 'unowned' }
          : { kind: 'owned', userId: info.ownerUserId }
      },
      delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      setOwner: async (deviceId, userId) => {
        await this.ctx.api.deviceManager.setOwner.mutate({ deviceId, userId })
      },
      removeDevice: async (deviceId) => {
        await this.ctx.api.deviceManager.remove.mutate({ deviceId })
      },
      now: () => Date.now(),
    }
  }
}
