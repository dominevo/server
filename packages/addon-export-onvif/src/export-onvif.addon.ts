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
import {
  createOnvifExportProvider,
  type InstanceRuntimeStatus,
  type OnvifInstanceRow,
} from './device-export-provider.js'
import { EndpointBook } from './endpoint-book.js'
import {
  buildInstanceForm,
  ONVIF_ADDON_ID,
  ONVIF_INSTANCE_KIND,
  OnvifEndpointsKind,
  OnvifInstancesKind,
  type OnvifEndpointBody,
  type OnvifInstanceBody,
} from './settings-schema.js'

const NAME_MAX_LENGTH = 100
const NAME_VALIDATOR = freeTextNameValidator('ONVIF', NAME_MAX_LENGTH)
const CAMERA_TYPE = 'camera'

export class ExportOnvifAddon extends BaseAddon<Readonly<Record<string, never>>> {
  private instances: RecordIntegrationInstances<OnvifInstanceBody> | null = null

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

    const provider = createOnvifExportProvider({
      addonId: this.ctx.id,
      logger: this.ctx.logger,
      listInstances: () => this.listInstanceRows(),
      book,
      deviceKnown: (deviceId) => this.isCamera(deviceId),
      nameOf: (deviceId) => this.deviceName(deviceId),
      serve: async (instance, endpoint) => this.serve(instance, endpoint),
      stop: async (instanceId, deviceId) => this.stop(instanceId, deviceId),
      runtimeStatus: (instanceId) => this.runtimeStatus(instanceId),
      addressOf: () => null,
      exposedNameOf: (instanceId, deviceId) => this.exposedNameOf(instanceId, deviceId),
      setExposedName: (instanceId, deviceId, name, dryRun) =>
        this.saveName(instanceId, deviceId, name, dryRun),
      isOn: (instanceId) => isInstanceOn(instanceId),
    })

    return {
      providers: [
        { capability: deviceExportCapability, provider },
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

  /** The ONVIF servers of an endpoint start here (next tasks); the allocation itself is the book's. */
  private serve(instance: OnvifInstanceRow, endpoint: OnvifEndpointBody): void {
    this.ctx.logger.debug('endpoint allocated', {
      tags: { deviceId: endpoint.deviceId },
      meta: { instanceId: instance.id, port: endpoint.port },
    })
  }

  private stop(instanceId: string, deviceId: number): void {
    this.ctx.logger.debug('endpoint stopped', { tags: { deviceId }, meta: { instanceId } })
  }

  private runtimeStatus(_instanceId: string): InstanceRuntimeStatus {
    return { state: 'ok' }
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
