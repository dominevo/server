/**
 * ONVIF export — hub-side. Every exposed Dominevo camera appears to an NVR as its own ONVIF
 * Profile S device. The addon is multi-instance: each NVR / console is one `integration-instances`
 * row (credentials, addressing mode), and every (instance, camera) pair owns one stable endpoint
 * kept by the `EndpointBook`.
 */
import { randomUUID } from 'node:crypto'
import {
  type AddonInitResult,
  type AddonApi,
  BaseAddon,
  deviceExportCapability,
  deviceRemovalHookCapability,
  errMsg,
  exposedNameStoreOf,
  freeTextNameValidator,
  integrationInstancesCapability,
  isInstanceOn,
  pruneExposedNames,
  readExposedName,
  RecordIntegrationInstances,
  saveExposedName,
} from '@dominevo/types'
import { createApiCameraGateway } from './camera-bridge.js'
import { createOnvifRemovalHook } from './device-removal-hook.js'
import { EndpointRuntime } from './endpoint-runtime.js'
import { createSocketTransport } from './macvlan/docker-client.js'
import { MacvlanManager } from './macvlan/macvlan-manager.js'
import { Discovery } from './onvif/discovery.js'
import { createOnvifExportProvider, type OnvifInstanceRow } from './device-export-provider.js'
import { EndpointBook } from './endpoint-book.js'
import {
  buildInstanceForm,
  ONVIF_ADDON_ID,
  ONVIF_INSTANCE_KIND,
  OnvifEndpointsKind,
  OnvifInstancesKind,
  type OnvifInstanceBody,
} from './settings-schema.js'

const NAME_MAX_LENGTH = 100
const NAME_VALIDATOR = freeTextNameValidator('ONVIF', NAME_MAX_LENGTH)
const CAMERA_TYPE = 'camera'

export class ExportOnvifAddon extends BaseAddon<Readonly<Record<string, never>>> {
  private instances: RecordIntegrationInstances<OnvifInstanceBody> | null = null
  private runtime: EndpointRuntime | null = null
  private book: EndpointBook | null = null
  private discovery: Discovery | null = null

  constructor() {
    super({})
  }

  protected override async onInitialize(): Promise<AddonInitResult> {
    const records = this.ctx.records
    if (records === undefined) {
      throw new Error('export-onvif: ctx.records is required (hub-only addon)')
    }
    await records.declare({ instances: OnvifInstancesKind, endpoints: OnvifEndpointsKind })
    const book = new EndpointBook(records.kind(OnvifEndpointsKind))
    await book.load()
    this.book = book

    const instances = new RecordIntegrationInstances(records, OnvifInstancesKind, {
      description: {
        role: 'services',
        instanceMode: 'multiple',
        kind: ONVIF_INSTANCE_KIND,
        canTest: false,
        kinds: [
          {
            id: ONVIF_INSTANCE_KIND,
            label: 'ONVIF target',
            functionCap: 'device-export',
            role: 'services',
          },
        ],
      },
      formSchema: () => buildInstanceForm(),
      initialBody: (name): OnvifInstanceBody => ({ name, addressing: 'port' }),
      mintId: () => `onvif-${randomUUID().slice(0, 8)}`,
      health: (_body, id) =>
        isInstanceOn(id)
          ? { status: { state: 'ok', label: 'On' } }
          : { status: { state: 'off', label: 'Off' } },
      configured: (body) => (body.username ?? '').length > 0,
      onChanged: async (id, change) => {
        if (change === 'deleted') {
          await book.dropInstance(id)
          await this.pruneNames(id)
        }
      },
    })
    this.instances = instances

    const logger = this.ctx.logger
    const discovery = new Discovery({ logger })
    this.discovery = discovery
    const docker = createSocketTransport()
    const runtime = new EndpointRuntime({
      gateway: createApiCameraGateway({ api: this.ctx.api, eventBus: this.ctx.eventBus, logger }),
      logger,
      book,
      discovery,
      macvlanFor: (network) => new MacvlanManager(docker, network, logger),
    })
    this.runtime = runtime

    const provider = createOnvifExportProvider({
      addonId: this.ctx.id,
      logger: this.ctx.logger,
      listInstances: () => this.listInstanceRows(),
      book,
      deviceKnown: (deviceId) => this.isCamera(deviceId),
      nameOf: (deviceId) => this.deviceName(deviceId),
      serve: (instance, endpoint) => runtime.start(instance, endpoint),
      stop: (instanceId, deviceId) => runtime.stop(instanceId, deviceId),
      runtimeStatus: (instanceId) => runtime.status(instanceId),
      addressOf: (endpoint) => runtime.addressOf(endpoint),
      exposedNameOf: (instanceId, deviceId) => this.exposedNameOf(instanceId, deviceId),
      setExposedName: (instanceId, deviceId, name, dryRun) =>
        this.saveName(instanceId, deviceId, name, dryRun),
      isOn: (instanceId) => isInstanceOn(instanceId),
    })

    const removalHook = createOnvifRemovalHook({
      logger,
      book,
      stop: (instanceId, deviceId) => runtime.stop(instanceId, deviceId),
    })

    return {
      providers: [
        { capability: deviceExportCapability, provider },
        { capability: deviceRemovalHookCapability, provider: removalHook },
        { capability: integrationInstancesCapability, provider: instances.toProvider() },
      ],
    }
  }

  private async listInstanceRows(): Promise<readonly OnvifInstanceRow[]> {
    const instances = this.instances
    if (instances === null) return []
    const rows = await instances.listResolved()
    return rows.map((row) => ({ id: row.id, body: row.body }))
  }

  private get api(): AddonApi {
    return this.ctx.api
  }

  private async isCamera(deviceId: number): Promise<boolean> {
    const device = await this.api.deviceManager.getDevice.query({ deviceId })
    return device !== null && device !== undefined && device.type === CAMERA_TYPE
  }

  private async deviceName(deviceId: number): Promise<string | null> {
    const device = await this.api.deviceManager.getDevice.query({ deviceId })
    return device?.name ?? null
  }

  /** Start every exposed endpoint again after a boot, and announce them. */
  override async onHubReachable(): Promise<void> {
    const runtime = this.runtime
    const instances = this.instances
    if (runtime === null || instances === null) return
    await this.discovery?.start().catch((err: unknown) => {
      this.ctx.logger.warn('WS-Discovery could not start', { meta: { error: errMsg(err) } })
    })
    for (const row of await this.listInstanceRows()) {
      if (!isInstanceOn(row.id)) continue
      for (const endpoint of this.book?.list(row.id) ?? []) {
        if (endpoint.exposed) await runtime.start(row, endpoint)
      }
    }
  }

  protected override async onShutdown(): Promise<void> {
    await this.runtime?.stopAll()
    await this.discovery?.stop()
  }

  private async exposedNameOf(instanceId: string, deviceId: number): Promise<string | null> {
    try {
      const store = exposedNameStoreOf(this.ctx.settings, ONVIF_ADDON_ID)
      return readExposedName(await store.read(deviceId), instanceId, NAME_VALIDATOR)
    } catch (err) {
      this.ctx.logger.warn('ONVIF name unreadable', {
        tags: { deviceId },
        meta: { instanceId, error: errMsg(err) },
      })
      return null
    }
  }

  private async saveName(
    instanceId: string,
    deviceId: number,
    name: string | null,
    dryRun: boolean,
  ): Promise<void> {
    await saveExposedName({
      store: exposedNameStoreOf(this.ctx.settings, ONVIF_ADDON_ID),
      deviceId,
      instanceId,
      raw: name,
      validate: NAME_VALIDATOR,
      ...(dryRun ? { dryRun: true } : {}),
    })
  }

  private async pruneNames(instanceId: string): Promise<void> {
    const settings = this.ctx.settings
    if (settings === undefined) return
    await pruneExposedNames(settings, instanceId)
  }
}

export default ExportOnvifAddon
