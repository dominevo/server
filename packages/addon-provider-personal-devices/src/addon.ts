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
  EventCategory,
  createEvent,
  deviceRemovalHookCapability,
  personalDeviceAppCapability,
} from '@dominevo/types'
import { PersonalDevice } from './devices/personal-device.js'
import type { PersonalDeviceHandle, PersonalDevicePorts } from './personal-device-ports.js'
import { personalDeviceRegistry } from './personal-device-registry.js'
import { PersonalDeviceService } from './personal-device-service.js'
import { PersonalPushService, testPushResultOf } from './push/personal-push-service.js'
import { PushHubId, personalDevicePushHubRecordKinds } from './push/push-hub-id.js'
import { personalDevicePushRecordKinds } from './push/push-record-kinds.js'
import { PUBLIC_RELAY_BASE_URL } from './push/relay-config.js'
import { PushRegistrationStore } from './push/push-registration-store.js'
import { RelayClient } from './push/relay-client.js'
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
  private push: PersonalPushService | null = null

  constructor() {
    super({})
  }

  protected override async onInitialize(): Promise<AddonInitResult> {
    const regs = this.providerRegistrationsFromSuper(await super.onInitialize())
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error(
        'provider-personal-devices needs ctx.records — check execution.placement (hub-only)',
      )
    }
    await records.declare(personalDevicePushRecordKinds)
    await records.declare(personalDevicePushHubRecordKinds)
    const service = new PersonalDeviceService(this.buildPorts())
    this.service = service
    const push = this.buildPush(PushRegistrationStore.of(records), PushHubId.of(records))
    this.push = push
    const removalHook = buildPersonalDeviceRemovalHook(this.ctx.logger, push)
    const app: IPersonalDeviceAppProvider = {
      register: (input) => service.register(input),
      listMine: (input) => service.listMine(input),
      adopt: (input) => service.adopt(input),
      report: (input) => service.report(input),
      unregister: (input) => service.unregister(input),
      getPushRelayInfo: () => push.relayInfo(),
      registerPush: (input) => push.registerPush(input),
      updatePush: (input) => push.updatePush(input),
      unregisterPush: (input) => push.unregisterPush(input),
      sendTestPush: async (input) =>
        testPushResultOf(await push.send(input.deviceId, input.notification)),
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
    const push = this.push
    if (push === null) throw new Error('provider-personal-devices: the push service is not built')
    const hook = buildPersonalDeviceRemovalHook(this.ctx.logger, push)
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

  private buildPush(store: PushRegistrationStore, hubId: PushHubId): PersonalPushService {
    const relay = new RelayClient((url, init) => fetch(url, init))
    return new PersonalPushService({
      logger: this.ctx.logger,
      store,
      relay,
      relayBaseUrl: PUBLIC_RELAY_BASE_URL,
      hubId: () => hubId.get(),
      device: (deviceId) => {
        const handle = personalDeviceRegistry.device(deviceId)
        return handle === null
          ? null
          : { deviceId, installationId: handle.snapshot().installationId }
      },
      ownerOf: async (deviceId) => {
        const info = await this.ctx.api.deviceManager.getDevice.query({ deviceId })
        return info?.ownerUserId ?? null
      },
      emit: (change) => {
        this.ctx.eventBus.emit(
          createEvent(
            EventCategory.PersonalDevicePushChanged,
            { type: 'addon', id: this.addonId },
            change,
          ),
        )
      },
      now: () => Date.now(),
    })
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
