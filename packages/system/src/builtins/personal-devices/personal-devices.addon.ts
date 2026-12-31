import { randomBytes, randomUUID } from 'node:crypto'
import {
  type AddonInitResult,
  addonRoutesCapability,
  appSourceCapability,
  armRemovalReconcile,
  BaseDeviceProvider,
  BatteryStatusSchema,
  buildAddonRouteProvider,
  type ConfigUISchema,
  type CreateDeviceSpec,
  createEvent,
  type DeviceConstructor,
  DeviceType,
  deviceRemovalHookCapability,
  doorbellCallCapability,
  EventCategory,
  type IDevice,
  type IPersonalDeviceAppProvider,
  type IPersonalDeviceSelfProvider,
  integrationInstancesCapability,
  isSecretMarker,
  NOTIFIER_GROUP_ADDON_ID,
  NOTIFIER_GROUP_KIND,
  notificationOutputCapability,
  ownerSinceInChain,
  type PersonalDeviceRegisterInput,
  personalDeviceAppCapability,
  personalDeviceSelfCapability,
  WALKIE_PLANE_PREFIX,
} from '@dominevo/types'
import { z } from 'zod'
import { createIntercomAppSource } from './app-source.js'
import {
  buildCallPassMethod,
  type CallPassHubDeps,
  callPassPorts,
  createLeftGrantsSweep,
  serveCallPasses,
} from './call/call-live-wiring.js'
import { CallPushSender, relayCallTransports } from './call/call-push-sender.js'
import { DoorbellCallAccess } from './call/doorbell-call-access.js'
import { buildDoorbellCallProvider } from './call/doorbell-call-provider.js'
import { type CallPhone, DoorbellCallService } from './call/doorbell-call-service.js'
import { DoorbellCallSettingsStore } from './call/doorbell-call-settings.js'
import { neutralBodyPort, readDoorbellCallTexts } from './call/doorbell-call-texts.js'
import {
  armDoorbellAccess,
  armDoorbellCalls,
  buildCallReplies,
  type CameraDeviceLookup,
  callerCanView,
  cameraOf,
  phonesNotBack,
} from './call/doorbell-call-wiring.js'
import { SelfTestCallService } from './call/self-test-call.js'
import { serverCatalogLookup } from './call/server-catalog-lookup.js'
import { PersonalDevice } from './devices/personal-device.js'
import { appKindIconRoutes, PERSONAL_DEVICES_ROUTE_ID } from './notify/app-kind-icon.js'
import {
  APP_TARGET_TEST_NOTIFICATION,
  buildAppNotificationOutput,
  sendResultOf,
} from './notify/app-notification-output.js'
import { buildAppTargetInstances } from './notify/app-target-instances.js'
import { DOMINEVO_APP_KIND } from './notify/app-target-kind.js'
import { PhoneMuteService } from './notify/phone-mute-service.js'
import { PhoneMuteStore } from './notify/phone-mutes.js'
import type { PersonalDeviceHandle, PersonalDevicePorts } from './personal-device-ports.js'
import { personalDeviceRegistry } from './personal-device-registry.js'
import { PersonalDeviceService } from './personal-device-service.js'
import { type PhoneRepointHook, withPhoneRepoint } from './phone-repoint.js'
import { createPushDeliveryHandler, PUSH_DELIVERY_PREFIX } from './push/delivery-route.js'
import { PushDeliveryStore } from './push/delivery-store.js'
import { PersonalPushService } from './push/personal-push-service.js'
import { pushActionRoutes } from './push/push-action-route.js'
import { newPushActionKey } from './push/push-action-token.js'
import { PushHubId, personalDevicePushHubRecordKinds } from './push/push-hub-id.js'
import { personalDevicePushRecordKinds } from './push/push-record-kinds.js'
import { PushRegistrationStore } from './push/push-registration-store.js'
import { RelayClient } from './push/relay-client.js'
import { PUBLIC_RELAY_BASE_URL } from './push/relay-config.js'
import { buildPersonalDeviceRemovalHook, type WalkieRevoker } from './removal-hook.js'
import {
  purgeRetiredBuckets,
  retiredBucketRecordKinds,
  retiredKindPorts,
} from './retired/retired-bucket-purge.js'
import { personalDeviceStayRecordKinds } from './stays/stay-record-kinds.js'
import { STAY_ADDRESS_PASS_MS, StayRecorder } from './stays/stay-recorder.js'
import { STAY_HISTORY_MAX_POINTS, type StayPorts, StayService } from './stays/stay-service.js'
import { StayStore } from './stays/stay-store.js'
import type { CoordinateRead } from './stays/stay-trail.js'
import { WalkieDndStore } from './walkie/walkie-dnd-store.js'
import { createWalkieUpgradeHandler, walkieHttpHandler } from './walkie/walkie-plane.js'
import {
  type WalkieDeviceLookup,
  walkieEffectiveDnd,
  walkieRouteOf,
} from './walkie/walkie-routing.js'
import { WalkieService } from './walkie/walkie-service.js'
import { WalkieSessions } from './walkie/walkie-sessions.js'
import { listTalkCameras } from './walkie/walkie-talk-cameras.js'
import { WalkieWakeSender } from './walkie/walkie-wake.js'
import { WatchPairingService } from './watch/watch-pairing-service.js'
import { WatchPairingStore } from './watch/watch-pairing-store.js'
import {
  createWatchPlaneHandler,
  pairRoutes,
  WATCH_CREDENTIAL_PREFIX,
  WATCH_REPORT_PREFIX,
} from './watch/watch-routes.js'
import { WidgetReloadSender } from './widgets/widget-reload-sender.js'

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
  /** The pending watch pairing grants: in memory, a restart drops them (planning#1282). */
  private readonly pairings = new WatchPairingStore()
  /** What a removed device leaves in the walkie plane; set when the plane is built. */
  private walkieRemoval: WalkieRevoker | null = null
  private push: PersonalPushService | null = null
  /** The sealed full payload of each trimmed push, by delivery id (24 h, in memory). */
  private readonly deliveryStore = new PushDeliveryStore(() => Date.now())
  /**
   * The HMAC key of the typed push actions (planning#1263): minted once, hidden state, a
   * keychain secret. Never an env var, never logged, never returned by a route.
   */
  protected override readonly secretStatePaths: readonly string[] = ['pushActionKey']
  private readonly pushActionKeyState = this.state('pushActionKey', z.string(), '')
  private callLists: DoorbellCallSettingsStore | null = null
  private callAccess: DoorbellCallAccess | null = null
  private phoneMutes: PhoneMuteStore | null = null
  private walkieDnd: WalkieDndStore | null = null
  private stayRecorder: StayRecorder | null = null
  /** The grants of an earlier run were ended (D1336). */
  private leftGrantsSweep: (() => void) | null = null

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
    await this.ensurePushActionKey()
    await records.declare(personalDevicePushRecordKinds)
    await records.declare(personalDevicePushHubRecordKinds)
    await records.declare(retiredBucketRecordKinds)
    await records.declare(personalDeviceStayRecordKinds)
    void purgeRetiredBuckets({
      kinds: retiredKindPorts(records),
      dataDir: this.ctx.dataDir,
      logger: this.ctx.logger,
    })
    const service = new PersonalDeviceService(this.buildPorts())
    this.service = service
    const pushStore = PushRegistrationStore.of(records)
    const hubId = PushHubId.of(records)
    const watch = this.buildWatchPairing(this.pairings, hubId)
    const relay = new RelayClient((url, init) => fetch(url, init), {
      onCollapseUnsupported: (baseUrl) =>
        this.ctx.logger.info(
          'personal device push: the relay refused collapseId (older than R0); sending without it for an hour',
          { meta: { relay: baseUrl } },
        ),
    })
    const push = this.buildPush(pushStore, hubId, relay)
    this.push = push
    const settings = this.ctx.settings
    if (settings === undefined) {
      throw new Error('provider-personal-devices needs ctx.settings for the doorbell call lists')
    }
    const callLists = new DoorbellCallSettingsStore({
      settings,
      logger: this.ctx.logger,
    })
    this.callLists = callLists
    const phoneMutes = new PhoneMuteStore({
      settings,
      logger: this.ctx.logger,
      now: () => Date.now(),
    })
    // A send reads the mirror only (D49): a push before this lands is not muted, and the load says so on failure.
    void phoneMutes.load()
    this.phoneMutes = phoneMutes
    const muteService = new PhoneMuteService({
      mutes: phoneMutes,
      ownerOf: async (deviceId) =>
        (await this.ctx.api.deviceManager.getDevice.query({ deviceId }))?.ownerUserId ?? null,
      groups: async () =>
        (
          await this.ctx.api.integrationInstances.listInstances.query({
            addonId: NOTIFIER_GROUP_ADDON_ID,
          })
        )
          .filter((row) => row.kind === NOTIFIER_GROUP_KIND)
          .map((row) => ({ id: row.id, name: row.name, config: row.formValues })),
    })
    const callSender = this.buildCallSender(pushStore, relay, push)
    const widgetSender = this.buildWidgetSender(pushStore, relay, push)
    const callAccess = new DoorbellCallAccess({
      logger: this.ctx.logger,
      after: (ms, run) => {
        const timer = setTimeout(run, ms)
        return () => clearTimeout(timer)
      },
      doorbells: () => callLists.doorbellIds(),
      phones: () => this.phones(),
      ownerOf: async (deviceId) =>
        (await this.ctx.api.deviceManager.getDevice.query({ deviceId }))?.ownerUserId ?? null,
      usersWhoSeeDevice: async (deviceId, userIds) =>
        (await this.ctx.api.auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
          .userIds,
    })
    this.callAccess = callAccess
    armDoorbellAccess({
      access: callAccess,
      lists: callLists,
      eventBus: this.ctx.eventBus,
      every: (ms, run) => {
        const timer = setInterval(run, ms)
        return () => clearInterval(timer)
      },
      addDisposer: (fn) => this.ctx.addDisposer(fn),
    })
    const calls = this.buildCalls(callLists, callAccess, callSender, hubId, push)
    armDoorbellCalls({
      eventBus: this.ctx.eventBus,
      calls,
      addDisposer: (fn) => this.ctx.addDisposer(fn),
    })
    const getDevice: CameraDeviceLookup = (deviceId) =>
      this.ctx.api.deviceManager.getDevice.query({ deviceId })
    // The press reads the lists from memory (D49); until this lands a press is dropped and logged.
    void callLists.load()
    const selfTestCall = new SelfTestCallService({
      logger: this.ctx.logger,
      checkOwner: (deviceId, caller, installationId) =>
        push.checkSelfTestOwner(deviceId, caller, installationId),
      admit: (deviceId, caller) => push.admitSelfTest(deviceId, caller),
      doorbellCameras: () => callLists.cameraIds(),
      allCameras: async () =>
        (
          await this.ctx.api.deviceManager.listAll.query({
            projection: 'slim',
            isCamera: true,
          })
        )
          .map((device) => device.id)
          .toSorted((a, b) => a - b),
      canView: (caller, cameraId) =>
        callerCanView(
          {
            getDevice,
            usersWhoSeeDevice: async (deviceId, userIds) =>
              (await this.ctx.api.auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
                .userIds,
          },
          caller,
          cameraId,
        ),
      ringRefusal: (phoneDeviceId) => callSender.refusalOf(phoneDeviceId),
      calls,
    })
    const walkie = await this.buildWalkie(settings, pushStore, relay, push)
    this.walkieRemoval = walkie.removal
    this.walkieDnd = walkie.dnd
    const stayStore = new StayStore(records)
    this.stayRecorder = this.buildStayRecorder(stayStore)
    this.watchOwnerChanges()
    const removalHook = this.buildRemovalHook(push, walkie.removal)
    const stays = this.buildStays(stayStore)
    const app: IPersonalDeviceAppProvider = {
      register: (input) => service.register(input),
      listMine: async (input) => push.withCallsOnly(await service.listMine(input)),
      adopt: (input) => service.adopt(input),
      report: (input) => service.report(input),
      unregister: (input) => service.unregister(input),
      createWatchPairing: (input) => watch.create(input),
      cancelWatchPairing: async (input) => watch.cancel(input),
      getPushRelayInfo: () => push.relayInfo(),
      registerPush: (input) => push.registerPush(input),
      updatePush: (input) => push.updatePush(input),
      unregisterPush: (input) => push.unregisterPush(input),
      reloadWidgets: (input) => widgetSender.send(input.deviceId),
      getLiveProtocol: async (input) => ({
        liveProtocol: await push.liveProtocolOf(input.deviceId),
      }),
      sendTestPush: (input) => push.sendTest(input),
      sendSelfTestPush: (input) => push.sendSelfTest(input),
      sendSelfTestCall: (input) => selfTestCall.send(input),
      listMyGroups: (input) => muteService.listMyGroups(input),
      listStays: (input) => stays.listStays(input),
      getMovement: (input) => stays.getMovement(input),
      setGroupMute: (input) => muteService.setGroupMute(input),
    }
    const self: IPersonalDeviceSelfProvider = {
      walkieTargets: (input) => walkie.service.targets(input),
      walkieStart: (input) => walkie.service.start(input),
      walkieRelease: (input) => walkie.service.release(input),
      setWalkieDnd: (input) => walkie.service.setDnd(input),
      ...buildCallReplies(push, calls),
      ...buildCallPassMethod({
        logger: this.ctx.logger,
        calls,
        ports: callPassPorts(this.callPassHub()),
        isOwnInstallation: (deviceId, installationId, caller) =>
          push.isOwnInstallation(deviceId, installationId, caller),
      }),
    }
    const doorbellCall = buildDoorbellCallProvider({
      logger: this.ctx.logger,
      store: callLists,
      cameraOf: (deviceId) => cameraOf(getDevice, deviceId),
      phones: () => this.phones(),
      canRing: (phoneDeviceId) => callSender.canRing(phoneDeviceId),
      phonesNotBack: (userId) =>
        phonesNotBack(
          {
            listRows: () =>
              this.ctx.api.deviceManager.listPersistedByAddon.query({ addonId: this.addonId }),
            isLive: (deviceId) => personalDeviceRegistry.device(deviceId) !== null,
            registeredBy: async (deviceId) =>
              (await this.ctx.api.deviceManager.loadConfig.query({ deviceId }))['userId'],
          },
          userId,
        ),
      callsOnly: (phoneDeviceId) => push.callsOnly(phoneDeviceId),
      ownerOf: async (deviceId) =>
        (await this.ctx.api.deviceManager.getDevice.query({ deviceId }))?.ownerUserId ?? null,
      boundCaps: async (deviceId) =>
        (await this.ctx.api.deviceManager.getBindings.query({ deviceId })).entries.map(
          (entry) => entry.capName,
        ),
      usersWhoSeeDevice: async (deviceId, userIds) =>
        (await this.ctx.api.auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
          .userIds,
      users: async () => {
        const users = await this.ctx.api.userManagement.listUsers.query()
        return users.map((user) => ({
          userId: user.id,
          label: user.displayName ?? user.username,
        }))
      },
    })
    await this.servePushDeliveries()
    await this.serveWalkie(walkie.sessions)
    await this.serveWatchPlanes(service, watch)
    await this.serveCallPasses(calls)
    const appTargets = buildAppTargetInstances({
      logger: this.ctx.logger,
      registrations: () => push.alertRegistrations(),
      device: async (deviceId) => {
        const info = await this.ctx.api.deviceManager.getDevice.query({ deviceId })
        if (info === null) return null
        const lateMedia = await push.lateMediaOf(deviceId)
        return {
          name: info.name,
          ownerUserId: info.ownerUserId ?? null,
          ...(lateMedia === undefined ? {} : { lateMedia }),
        }
      },
      test: async (deviceId) => {
        const result = sendResultOf(await push.send(deviceId, APP_TARGET_TEST_NOTIFICATION))
        return result.error === undefined
          ? { success: result.success }
          : { success: result.success, error: result.error }
      },
    })
    const appOutput = buildAppNotificationOutput({
      addonId: this.addonId,
      logger: this.ctx.logger,
      send: (deviceId, notification, face) => push.send(deviceId, notification, face),
      mutes: phoneMutes,
    })
    const iconRoutes = buildAddonRouteProvider(PERSONAL_DEVICES_ROUTE_ID, [
      ...appKindIconRoutes([DOMINEVO_APP_KIND]),
      ...pairRoutes({ logger: this.ctx.logger, service: watch }),
      ...pushActionRoutes({
        logger: this.ctx.logger,
        now: () => Date.now(),
        key: () => this.pushActionKey(),
        ownerOf: async (deviceId) =>
          (await this.ctx.api.deviceManager.getDevice.query({ deviceId }))?.ownerUserId ?? null,
        apply: (input) => this.ctx.api.notificationRules.applyPushAction.mutate(input),
      }),
    ])
    return {
      providers: [
        ...regs,
        { capability: integrationInstancesCapability, provider: appTargets },
        { capability: notificationOutputCapability, provider: appOutput },
        { capability: addonRoutesCapability, provider: iconRoutes },
        { capability: personalDeviceAppCapability, provider: app },
        { capability: personalDeviceSelfCapability, provider: self },
        { capability: deviceRemovalHookCapability, provider: removalHook },
        { capability: doorbellCallCapability, provider: doorbellCall },
        { capability: appSourceCapability, provider: createIntercomAppSource() },
      ],
    }
  }

  /** The signing key, or null while the keychain cannot serve it (a marker is never a key). */
  private async pushActionKey(): Promise<string | null> {
    const key = await this.pushActionKeyState.get()
    return key === '' || isSecretMarker(key) ? null : key
  }

  /** Mint the key once. A key the keychain holds but cannot serve is NOT replaced. */
  private async ensurePushActionKey(): Promise<void> {
    if ((await this.pushActionKeyState.get()) !== '') return
    await this.pushActionKeyState.set(newPushActionKey())
    this.ctx.logger.info('personal device push: typed-action signing key created')
  }

  /**
   * `GET push/delivery/<dlv>`: the sealed full payload of a trimmed push, for the phone's
   * device credential (planning#1285). Without a data plane a trimmed push is only trimmed.
   */
  private async servePushDeliveries(): Promise<void> {
    const plane = this.ctx.dataPlane
    if (plane === undefined) {
      this.ctx.logger.warn(
        'personal devices: no data plane, trimmed pushes cannot offer their full content',
      )
      return
    }
    await plane.serve({
      prefix: PUSH_DELIVERY_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      handler: createPushDeliveryHandler({ store: this.deliveryStore, logger: this.ctx.logger }),
    })
  }

  /**
   * The two watch-only planes (`watch/credential`, `watch/report`): the hub verifies the watch's
   * own credential at the gate and writes the caller headers; the handler accepts only a
   * credential bound to a watch its owner still owns. `watch/pair` is a public ROUTE, not a plane.
   */
  private async serveWatchPlanes(
    service: PersonalDeviceService,
    pairing: WatchPairingService,
  ): Promise<void> {
    const plane = this.ctx.dataPlane
    if (plane === undefined) {
      this.ctx.logger.warn(
        'personal devices: no data plane, a paired watch cannot refresh or report',
      )
      return
    }
    const deps = {
      logger: this.ctx.logger,
      service: pairing,
      handle: (deviceId: number) => personalDeviceRegistry.device(deviceId),
      ownerOf: async (deviceId: number) =>
        (await this.ctx.api.deviceManager.getDevice.query({ deviceId }))?.ownerUserId ?? null,
      report: (input: Parameters<PersonalDeviceService['report']>[0]) => service.report(input),
    }
    await plane.serve({
      prefix: WATCH_CREDENTIAL_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      handler: createWatchPlaneHandler('credential', deps),
    })
    await plane.serve({
      prefix: WATCH_REPORT_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      handler: createWatchPlaneHandler('report', deps),
    })
  }

  /** `call-live/<callId>`: the pass of one doorbell call, for the phone's device credential. */
  private async serveCallPasses(calls: DoorbellCallService): Promise<void> {
    const plane = this.ctx.dataPlane
    if (plane === undefined) {
      this.ctx.logger.warn(
        'personal devices: no data plane, a ringing phone cannot open the camera',
      )
      return
    }
    await serveCallPasses({ plane, logger: this.ctx.logger, calls, ...this.callPassHub() })
  }

  /** What a pass of a call asks the hub, on the route and on `callPass` alike. */
  private callPassHub(): CallPassHubDeps {
    return {
      getDevice: (deviceId) => this.ctx.api.deviceManager.getDevice.query({ deviceId }),
      usersWhoSeeDevice: async (deviceId, userIds) =>
        (await this.ctx.api.auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
          .userIds,
      publicBase: async () =>
        (await this.ctx.api.localNetwork.getAddresses.query()).roles.publicEndpoint.resolved,
      mint: (input) => this.ctx.api.liveViewLink.mint.mutate(input),
    }
  }

  private buildWatchPairing(store: WatchPairingStore, hubId: PushHubId): WatchPairingService {
    const ports = this.buildPorts()
    return new WatchPairingService({
      logger: this.ctx.logger,
      store,
      now: () => Date.now(),
      handles: ports.handles,
      handle: ports.handle,
      ownerOf: ports.ownerOf,
      createDevice: (input, userId, pairedWith) => ports.createDevice(input, userId, pairedWith),
      setOwner: ports.setOwner,
      removeDevice: ports.removeDevice,
      mint: (input) =>
        this.ctx.api.liveViewLink.mintDeviceToken.mutate({ ...input, surface: 'watch' }),
      hub: async () => {
        const [id, info, addresses] = await Promise.all([
          hubId.get(),
          this.ctx.api.system.info.query(),
          this.ctx.api.localNetwork.getAddresses.query(),
        ])
        return {
          hubId: id,
          hubName: info.serverName.name,
          mediaBase: {
            public: addresses.roles.publicEndpoint.resolved,
            local: addresses.roles.internal.resolved,
          },
        }
      },
    })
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
    this.leftGrantsSweep ??= createLeftGrantsSweep({
      logger: this.ctx.logger,
      endAll: () => this.ctx.api.liveViewLink.endGrants.mutate({ all: true }),
    })
    this.leftGrantsSweep()
    // The devices activated before the hub answered could not read their owner.
    this.dropFormerOwnerPositions()
    // A load that failed at boot (the hub was not reachable yet) is repeated here.
    void this.callLists?.load()
    const push = this.push
    if (push === null) throw new Error('provider-personal-devices: the push service is not built')
    const walkieRemoval = this.walkieRemoval
    if (walkieRemoval === null) {
      throw new Error('provider-personal-devices: the walkie plane is not built')
    }
    const hook = this.buildRemovalHook(push, walkieRemoval)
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

  /**
   * The walkie plane's parts (planning#1305): the floors, the do-not-disturb mirror, the wake
   * sender through the relay and the service the app calls. The sweep timer ends idle and
   * over-long sessions; it and the open floors go with the addon.
   */
  private async buildWalkie(
    settings: NonNullable<typeof this.ctx.settings>,
    pushStore: PushRegistrationStore,
    relay: RelayClient,
    push: PersonalPushService,
  ): Promise<{
    readonly service: WalkieService
    readonly sessions: WalkieSessions
    readonly removal: WalkieRevoker
    readonly dnd: WalkieDndStore
  }> {
    const sessions = new WalkieSessions({
      now: () => Date.now(),
      newId: () => randomUUID(),
      logger: this.ctx.logger,
    })
    const sweep = setInterval(() => sessions.sweep(), 500)
    this.ctx.addDisposer(() => {
      clearInterval(sweep)
      sessions.dispose()
    })
    const dnd = new WalkieDndStore({ settings, logger: this.ctx.logger })
    void dnd.load()
    const walkieLookup: WalkieDeviceLookup = (deviceId) =>
      personalDeviceRegistry.device(deviceId)?.snapshot() ?? null
    const waker = new WalkieWakeSender({
      logger: this.ctx.logger,
      store: pushStore,
      sendWake: (request) => relay.sendWake({ baseUrl: PUBLIC_RELAY_BASE_URL, ...request }),
      now: () => Date.now(),
      pushLost: (deviceId, reason) => push.pushLost(deviceId, reason),
      walkieTokenLost: (deviceId, kind) => push.walkieTokenLost(deviceId, kind),
      routeOf: (deviceId) => walkieRouteOf(walkieLookup, deviceId),
    })
    const service = new WalkieService({
      logger: this.ctx.logger,
      now: () => Date.now(),
      newToken: () => randomBytes(24).toString('base64url'),
      sessions,
      dnd: {
        isDnd: (deviceId) => walkieEffectiveDnd(walkieLookup, dnd, deviceId),
        set: (deviceId, value) => dnd.set(deviceId, value),
      },
      waker,
      assertCaller: (deviceId, installationId, caller) =>
        push.assertOwnInstallation(deviceId, installationId, caller),
      devices: () =>
        personalDeviceRegistry.all().map((handle) => {
          const snapshot = handle.snapshot()
          return {
            deviceId: handle.deviceId,
            name: snapshot.name,
            userId: snapshot.userId,
            form: snapshot.kind === 'watch' ? 'watch' : 'phone',
          }
        }),
      talkCameras: (caller) =>
        listTalkCameras(
          {
            cameras: async () =>
              (
                await this.ctx.api.deviceManager.listAll.query({
                  projection: 'slim',
                  isCamera: true,
                })
              ).map((device) => ({ id: device.id, name: device.name, online: device.online })),
            usersWhoSeeDevice: async (deviceId, userIds) =>
              (await this.ctx.api.auth.usersWhoSeeDevice.query({ deviceId, userIds: [...userIds] }))
                .userIds,
            boundCaps: async (deviceIds) =>
              new Map(
                (
                  await this.ctx.api.deviceManager.getBindingsBatch.query({
                    deviceIds: [...deviceIds],
                  })
                ).map((row) => [row.deviceId, row.entries.map((entry) => entry.capName)]),
              ),
          },
          caller,
        ),
      ownerName: async (userId) => {
        const user = (await this.ctx.api.userManagement.listUsers.query()).find(
          (row) => row.id === userId,
        )
        return user === undefined ? '' : (user.displayName ?? user.username)
      },
      groups: async () =>
        (
          await this.ctx.api.integrationInstances.listInstances.query({
            addonId: NOTIFIER_GROUP_ADDON_ID,
          })
        )
          .filter((row) => row.kind === NOTIFIER_GROUP_KIND)
          .map((row) => ({ id: row.id, name: row.name, config: row.formValues })),
      planeAvailable: () => this.ctx.dataPlane !== undefined,
      planeBase: async () =>
        (await this.ctx.api.localNetwork.getAddresses.query()).roles.publicEndpoint.resolved,
      addonId: PERSONAL_DEVICES_ROUTE_ID,
    })
    return {
      service,
      sessions,
      dnd,
      removal: {
        revoke: (deviceId) => sessions.revoke(deviceId),
        forget: (deviceId) => dnd.forget(deviceId),
      },
    }
  }

  /**
   * `WS walkie/<sessionId>/send` and `listen?lt=…`: the half-duplex audio plane. Without a data
   * plane `walkieStart` refuses `no-transport` (the service checks `planeAvailable`); it is logged here.
   */
  private async serveWalkie(sessions: WalkieSessions): Promise<void> {
    const plane = this.ctx.dataPlane
    if (plane === undefined) {
      this.ctx.logger.warn('personal devices: no data plane, the walkie-talkie cannot carry audio')
      return
    }
    await plane.serve({
      prefix: WALKIE_PLANE_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      websocket: true,
      upgrade: createWalkieUpgradeHandler({ logger: this.ctx.logger, sessions }),
      handler: walkieHttpHandler,
    })
  }

  private phones(): CallPhone[] {
    return personalDeviceRegistry.all().map((handle) => {
      const snapshot = handle.snapshot()
      return {
        deviceId: handle.deviceId,
        userId: snapshot.userId,
        name: snapshot.name,
      }
    })
  }

  private buildCallSender(
    store: PushRegistrationStore,
    relay: RelayClient,
    push: PersonalPushService,
  ): CallPushSender {
    return new CallPushSender({
      logger: this.ctx.logger,
      store,
      liveProtocolDefault: async () =>
        (await this.ctx.api.streamBroker.getLiveProtocolDefault.query()).liveProtocolDefault,
      // The relay carries the call push of the phones it has a call token for.
      transports: relayCallTransports((request) =>
        relay.sendCall({ baseUrl: PUBLIC_RELAY_BASE_URL, ...request }),
      ),
      pushLost: (deviceId, reason) => push.pushLost(deviceId, reason),
      callTokenLost: (deviceId) => push.callTokenLost(deviceId),
    })
  }

  private buildWidgetSender(
    store: PushRegistrationStore,
    relay: RelayClient,
    push: PersonalPushService,
  ): WidgetReloadSender {
    return new WidgetReloadSender({
      logger: this.ctx.logger,
      store,
      // Only iOS has a widget push transport; any other platform is refused by name.
      transports: {
        ios: {
          send: (credential) =>
            relay.sendWidgetReload({ baseUrl: PUBLIC_RELAY_BASE_URL, credential }),
        },
      },
      pushLost: (deviceId, reason) => push.pushLost(deviceId, reason),
      widgetTokenLost: (deviceId, why) => push.widgetTokenLost(deviceId, why),
    })
  }

  /** The phones are only now there to be asked about. */
  protected override async onRestorePassDone(): Promise<void> {
    await this.callAccess?.refresh()
  }

  private buildCalls(
    callLists: DoorbellCallSettingsStore,
    access: DoorbellCallAccess,
    sender: CallPushSender,
    hubId: PushHubId,
    push: PersonalPushService,
  ): DoorbellCallService {
    return new DoorbellCallService({
      logger: this.ctx.logger,
      setting: (deviceId) => callLists.read(deviceId),
      mayRing: (doorbellId, phone) => access.mayRing(doorbellId, phone),
      phones: () => this.phones(),
      hubId: () => hubId.get(),
      cameraName: async (cameraId) => {
        const device = await this.ctx.api.deviceManager.getDevice.query({
          deviceId: cameraId,
        })
        return device?.name ?? null
      },
      // Nothing on the hub makes a live page for a notification yet: the notification goes
      // without one, and says so in the log. The producer plugs in here.
      liveUrl: async () => null,
      sendCall: (phoneDeviceId, ring) => sender.send(phoneDeviceId, ring),
      callRefusal: (phoneDeviceId) => sender.refusalOf(phoneDeviceId),
      notify: (phoneDeviceId, notification) => push.send(phoneDeviceId, notification),
      // Read per notification, never kept: the language is the hub's to change (D224).
      texts: () =>
        readDoorbellCallTexts({
          defaultLanguage: async () => (await this.ctx.api.system.info.query()).defaultLanguage,
          lookup: serverCatalogLookup,
        }),
      schedule: (ms, run) => {
        const timer = setTimeout(() => void run(), ms)
        return () => clearTimeout(timer)
      },
      now: () => Date.now(),
      newCallId: () => randomUUID(),
      newGrantRef: () => randomUUID(),
      endGrants: async (refs) => {
        await this.ctx.api.liveViewLink.endGrants.mutate({ refs: [...refs] })
      },
    })
  }

  private buildPush(
    store: PushRegistrationStore,
    hubId: PushHubId,
    relay: RelayClient,
  ): PersonalPushService {
    return new PersonalPushService({
      logger: this.ctx.logger,
      store,
      relay,
      relayBaseUrl: PUBLIC_RELAY_BASE_URL,
      groups: {
        get: async (groupId) => {
          const rows = await this.ctx.api.integrationInstances.listInstances.query({
            addonId: NOTIFIER_GROUP_ADDON_ID,
          })
          const row = rows.find((r) => r.kind === NOTIFIER_GROUP_KIND && r.id === groupId)
          return row === undefined ? null : { id: row.id, name: row.name, config: row.formValues }
        },
      },
      hubId: () => hubId.get(),
      neutralBody: neutralBodyPort(this.ctx.api, serverCatalogLookup),
      credentials: {
        mint: (input) => this.ctx.api.liveViewLink.mintDeviceToken.mutate(input),
        revoke: async (deviceId) =>
          (await this.ctx.api.liveViewLink.revokeDeviceTokens.mutate({ deviceId })).revoked,
      },
      device: (deviceId) => {
        const handle = personalDeviceRegistry.device(deviceId)
        return handle === null
          ? null
          : {
              deviceId,
              installationId: handle.snapshot().installationId,
              appVersion: handle.snapshot().appVersion,
            }
      },
      ownerOf: async (deviceId) => {
        const info = await this.ctx.api.deviceManager.getDevice.query({ deviceId })
        return info?.ownerUserId ?? null
      },
      ownerIsAdmin: async (userId) =>
        (await this.ctx.api.userManagement.listUsers.query()).some(
          (user) => user.id === userId && user.isAdmin,
        ),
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
      actions: { key: () => this.pushActionKey() },
      more: {
        store: this.deliveryStore,
        baseUrl: async () =>
          (await this.ctx.api.localNetwork.getAddresses.query()).roles.publicEndpoint.resolved,
      },
      // `asleep`: a battery camera whose session is closed (its stream is built when asked).
      cameraAsleep: async (deviceId) => {
        const aggregate = await this.ctx.api.deviceManager.getDeviceStatusAggregateBatch.query({
          deviceIds: [deviceId],
          caps: ['battery'],
        })
        const battery = BatteryStatusSchema.safeParse(aggregate[String(deviceId)]?.battery)
        return battery.success ? battery.data.sleeping : undefined
      },
      // The media of a test push is the notification centre's to make: links only (D613).
      testMedia: (input) => this.ctx.api.notificationRules.produceTestMedia.mutate(input),
    })
  }

  /** Saves every closed stay with its address (D1250); its timers go with the addon. */
  private buildStayRecorder(store: StayStore): StayRecorder {
    const recorder = new StayRecorder({
      ...this.stayPorts(),
      store,
      // As the hub has it: the geocoder answers in languages the UI does not ship.
      language: async () => (await this.ctx.api.system.info.query()).defaultLanguage ?? 'en',
      devices: () => personalDeviceRegistry.all().map((handle) => handle.deviceId),
      schedule: (ms, run) => {
        const timer = setTimeout(run, ms)
        return () => clearTimeout(timer)
      },
    })
    const pass = setInterval(() => {
      void recorder.pass()
      this.dropFormerOwnerPositions()
    }, STAY_ADDRESS_PASS_MS)
    // A trail the history took on the device's own retry: no report comes back to say so.
    personalDeviceRegistry.onTrailRecorded((deviceId) => recorder.trailRecorded(deviceId))
    this.ctx.addDisposer(() => {
      clearInterval(pass)
      personalDeviceRegistry.onTrailRecorded(null)
      recorder.dispose()
    })
    return recorder
  }

  /**
   * The last place of a former owner leaves the live state (D1250). The event only makes it quick:
   * each device decides from its own fix and the date the hub holds, so a lost event is made good
   * by its activation and by the hourly pass. Every device is asked, not only the one named: the
   * ownership can be that of a parent.
   */
  private watchOwnerChanges(): void {
    this.subscribe({ category: EventCategory.DeviceMetaChanged }, (event) => {
      if (event.data.field === 'ownerUserId') this.dropFormerOwnerPositions()
    })
  }

  private dropFormerOwnerPositions(): void {
    for (const handle of personalDeviceRegistry.all()) void handle.dropFormerOwnerPosition()
  }

  /** Since when a device belongs to its present owner, its own or a parent's; null = always. */
  private ownerSince(deviceId: number): Promise<number | null> {
    return ownerSinceInChain(
      (id) => this.ctx.api.deviceManager.getDevice.query({ deviceId: id }),
      deviceId,
    )
  }

  private buildStays(saved: StayStore): StayService {
    return new StayService({
      ...this.stayPorts(),
      saved,
      ownerOf: async (deviceId) =>
        (await this.ctx.api.deviceManager.getDevice.query({ deviceId }))?.ownerUserId ?? null,
      ownerSinceOf: (deviceId) => this.ownerSince(deviceId),
    })
  }

  /** The trail from the device history, the address from `geocoder`, the places from `places`. */
  private stayPorts(): Pick<StayPorts, 'logger' | 'now' | 'readCoordinate' | 'places' | 'reverse'> {
    const api = this.ctx.api
    return {
      logger: this.ctx.logger,
      now: () => Date.now(),
      readCoordinate: async (deviceId, key, fromMs, toMs): Promise<CoordinateRead> => {
        const result = await api.deviceHistory.query.query({
          deviceId,
          key,
          from: fromMs,
          to: toMs,
          resolution: 'raw',
          maxPoints: STAY_HISTORY_MAX_POINTS,
        })
        const series = result.series[0]
        const held = series?.before?.value ?? null
        const heldAtMs = series?.before?.t ?? null
        const points = (series?.points ?? []).flatMap((point) =>
          point.last === null ? [] : [{ atMs: point.t, value: point.last }],
        )
        return { held, heldAtMs, points, truncated: result.truncated }
      },
      places: () => api.places.list.query({}),
      reverse: async (deviceId, latitude, longitude, locale) => {
        try {
          return await api.geocoder.reverse.query({ latitude, longitude, locale, deviceId })
        } catch (err: unknown) {
          this.ctx.logger.warn('personal device stay address: the geocoder did not answer', {
            tags: { deviceId },
            meta: { error: err instanceof Error ? err.message : String(err) },
          })
          return { state: 'failed' }
        }
      },
    }
  }

  /** The removal hook, plus the re-point that folds a duplicate phone record into the survivor (planning#1301). */
  private buildRemovalHook(push: PersonalPushService, walkie: WalkieRevoker): PhoneRepointHook {
    const mutes = this.phoneMutes
    const dnd = this.walkieDnd
    const callLists = this.callLists
    const stays = this.stayRecorder
    if (mutes === null || dnd === null || callLists === null || stays === null) {
      throw new Error('provider-personal-devices: the phone stores are not built')
    }
    const ports = this.buildPorts()
    return withPhoneRepoint(
      buildPersonalDeviceRemovalHook(this.ctx.logger, push, this.pairings, walkie, stays),
      {
        logger: this.ctx.logger,
        handles: ports.handles,
        handle: ports.handle,
        ownership: async (deviceId) => {
          const info = await this.ctx.api.deviceManager.getDevice.query({ deviceId })
          return { userId: info?.ownerUserId ?? null, since: info?.ownerSince ?? null }
        },
        mutes,
        dnd,
        callLists,
        stays,
      },
    )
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
      createDevice: async (
        input: PersonalDeviceRegisterInput,
        userId: string,
        pairedWith?: number,
      ) => {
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
            ...(pairedWith === undefined ? {} : { pairedWith }),
          },
          null,
          { type: DeviceType.PersonalDevice, name: input.name },
        )
        return created
      },
      trailRecorded: (deviceId) => this.stayRecorder?.trailRecorded(deviceId),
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
      merge: {
        repoint: (input) => this.ctx.api.deviceManager.repointDeviceReferences.mutate(input),
        installedAddons: async () => {
          const roster = await this.ctx.api.addons.list.query({})
          return new Set(roster.map((item) => item.manifest.id))
        },
        movePush: (from, to) => this.pushService().moveRegistration(from, to),
        finishPushMove: (from, to) => this.pushService().finishMove(from, to),
      },
    }
  }

  private pushService(): PersonalPushService {
    if (this.push === null)
      throw new Error('provider-personal-devices: the push service is not built')
    return this.push
  }
}
