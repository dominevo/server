import { describe, expect, it } from 'vitest'
import { checkApiCall } from '../api-call-gate.js'
import { callableThatLookDestructive, classifyMutation } from '../api-call-policy.js'
import { catalogueIndex, parseApiCatalogue } from '../api-catalogue.js'
import { isSecretBearing } from '../query-gate.js'
import { findSecretField, isSecretKey, redactSecretLike } from '../secret-heuristics.js'

function method(path: string, kind: string, auth: string): Record<string, unknown> {
  return { path, kind, auth, capability: 'c', description: 'd', input: null }
}

const MUTATIONS: readonly string[] = [
  'tags.ensureTag',
  'notificationRules.setRuleEnabled',
  'addons.uninstallPackage',
  'serverManagement.applyServerUpdate',
  'update.installUpdate',
  'backup.restore',
  'userManagement.deleteUser',
  'pipelineAnalytics.wipeAllAnalytics',
  'nodes.restartNode',
  'lockControl.unlock',
  'cover.open',
  'deviceManager.runDeviceAction',
  'nodes.executeQuery',
  'aiActions.runAction',
  'brandNewRouter.doThing',
  'integrationInstances.createInstance',
  'deviceManager.adoptionAdoptPicked',
  'deviceManager.adoptionRefresh',
  'deviceManager.adoptionRefreshCandidates',
  'integrations.createExportInstance',
  'pipelineOrchestrator.setAgentInferenceDevices',
  'pipelineOrchestrator.setAgentCapabilities',
  'deviceManager.setWrapperActive',
  'deviceManager.setDisabled',
  'privacyMask.setMask',
  'privacyMask.setAudioEnabled',
  'streamBroker.setDeviceAudioMute',
]

const INDEX = catalogueIndex(
  parseApiCatalogue({
    catalogueVersion: 1,
    detail: 'inputs',
    capabilities: [],
    methods: [
      method('nodes.topology', 'query', 'admin'),
      method('devices.list', 'query', 'protected'),
      method('events.watch', 'subscription', 'protected'),
      method('keychain.resolve', 'query', 'admin'),
      method('userManagement.getTotpSecretQr', 'query', 'admin'),
      method('streamBroker.regenerateRtspToken', 'query', 'admin'),
      ...MUTATIONS.map((p) => method(p, 'mutation', 'admin')),
    ],
  }),
)

describe('isSecretKey', () => {
  it.each([
    'password',
    'passwd',
    'pass',
    'pin',
    'userPin',
    'otp',
    'totp',
    'authToken',
    'auth',
    'authorization',
    'jwt',
    'pwd',
    'cert',
    'certificate',
    'pem',
    'key',
    'apiKey',
    'privateKey',
    'recoveryPhrase',
    'sessionId',
    'ssh',
    'sshKey',
    'client_secret',
  ])('flags %s', (key) => {
    expect(isSecretKey(key)).toBe(true)
  })

  it.each([
    'deviceId',
    'name',
    'mapping',
    'shipping',
    'pinned',
    'keyboard',
    'enabled',
    'monkey',
  ])('lets %s through', (key) => {
    expect(isSecretKey(key)).toBe(false)
  })

  it('counts a bare code only on an auth-like method', () => {
    expect(isSecretKey('code')).toBe(false)
    expect(isSecretKey('code', 'userManagement.confirmTotp')).toBe(true)
    expect(isSecretKey('verifyCode', 'userPasskeys.finish')).toBe(true)
    expect(isSecretKey('countryCode', 'places.upsert')).toBe(false)
  })

  it('never treats the gate handle as a secret', () => {
    expect(isSecretKey('confirm_token')).toBe(false)
  })
})

describe('findSecretField', () => {
  it('finds a secret-looking key at any depth and names its path', () => {
    expect(findSecretField({ name: 'x', cfg: { password: 'p' } })).toBe('cfg.password')
    expect(findSecretField({ items: [{ apiKey: 'k' }] })).toBe('items[0].apiKey')
    expect(findSecretField({ client_secret: 's' })).toBe('client_secret')
  })

  it('finds a credential in a VALUE under an innocent key', () => {
    expect(findSecretField({ url: 'rtsp://admin:hunter2@10.0.0.5/stream' })).toBe('url (value)')
    expect(findSecretField({ note: 'eyJhbGciOi.eyJzdWIiOiIx.SflKxwRJSM' })).toBe('note (value)')
    expect(findSecretField({ h: 'Bearer abc.def' })).toBe('h (value)')
    expect(findSecretField({ url: 'https://example.org/path' })).toBeNull()
  })

  it('lets an input without one through', () => {
    expect(findSecretField({ deviceId: 1, name: 'Front door', enabled: true })).toBeNull()
    expect(findSecretField(null)).toBeNull()
  })
})

describe('redactSecretLike', () => {
  it('redacts credential keys and credential-looking values, recursively, and keeps the rest', () => {
    const out = redactSecretLike({
      id: 3,
      rows: [{ pin: '1234', label: 'a', link: 'rtsp://u:p@h/x' }],
      confirm_token: 'keep',
    })
    expect(out).toEqual({
      id: 3,
      rows: [{ pin: '[SECRET]', label: 'a', link: '[SECRET]' }],
      confirm_token: 'keep',
    })
  })
})

describe('isSecretBearing', () => {
  it.each([
    'userManagement.setupTotp',
    'streamBroker.regenerateRtspToken',
    'cameras.getCredentials',
    'keychainAdmin.downloadRecoveryKey',
    'x.exportPrivateKey',
  ])('refuses %s', (p) => {
    expect(isSecretBearing(p)).toBe(true)
  })
})

describe('classifyMutation', () => {
  it('classifies each class', () => {
    expect(classifyMutation('tags.ensureTag').kind).toBe('callable')
    expect(classifyMutation('addons.uninstallPackage')).toEqual({
      kind: 'curated',
      tool: 'configure_addon_uninstall',
    })
    expect(classifyMutation('aiActions.runAction').kind).toBe('operator-only')
    expect(classifyMutation('lockControl.unlock').kind).toBe('blocked')
    expect(classifyMutation('deviceManager.runDeviceAction').kind).toBe('blocked')
    expect(classifyMutation('somethingNew.run').kind).toBe('unclassified')
  })

  it('blocks what moves a device, handles a credential, a position or a voice, and says why', () => {
    const reasons: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
      [
        /actuates/,
        [
          'cameraControls.run',
          'deviceTiles.run',
          'deviceTiles.runControl',
          'homeChange.answer',
          'homeChange.cover',
          'homeChange.power',
          'homeChange.run',
          'homeChange.temperature',
          'mediaCast.control',
          'mediaCast.start',
          'mediaCast.stop',
        ],
      ],
      [
        /credential/,
        [
          'artifacts.mintLink',
          'liveViewLink.mint',
          'liveViewLink.mintDeviceToken',
          'liveViewLink.revokeDeviceTokens',
          'lockCredentials.setCredential',
          'lockCredentials.refreshUsers',
          'lockGuestAccess.createGuestAccess',
          'personalDeviceApp.adopt',
          'personalDeviceApp.createWatchPairing',
          'personalDeviceApp.register',
          'personalDeviceApp.registerPush',
          'personalDeviceApp.updatePush',
        ],
      ],
      [/position/, ['mapProvider.renderStaticMap', 'personalDeviceApp.report']],
      [
        /voice/,
        [
          'personalDeviceApp.sendSelfTestCall',
          'personalDeviceSelf.answerCall',
          'personalDeviceSelf.callPass',
          'personalDeviceSelf.declineCall',
          'personalDeviceSelf.setWalkieDnd',
          'personalDeviceSelf.walkieRelease',
          'personalDeviceSelf.walkieStart',
        ],
      ],
    ]
    for (const [reason, paths] of reasons) {
      for (const path of paths) {
        expect(classifyMutation(path), path).toEqual({
          kind: 'blocked',
          reason: expect.stringMatching(reason),
        })
      }
    }
  })

  it('leaves the rest of those routers to the operator', () => {
    for (const path of [
      'artifacts.derive',
      'calendarSource.createEvent',
      'calendarsEdit.moveEvent',
      'dashboards.delete',
      'deviceTiles.setTileChoice',
      'doorbellCall.setSettings',
      'eventEmitter.setSettings',
      'mediaTranscode.start',
      'nodeStreams.open',
      'personalDeviceApp.sendTestPush',
      'personalDeviceApp.setGroupMute',
      'siteModes.setOverride',
    ]) {
      expect(classifyMutation(path), path).toEqual({ kind: 'operator-only' })
    }
  })

  it('has no callable entry that reads as destructive', () => {
    expect(callableThatLookDestructive()).toEqual([])
  })
})

describe('checkApiCall', () => {
  it('allows a query at the credential tier and a callable mutation', () => {
    expect(checkApiCall(INDEX, 'nodes.topology', {}, 'admin')).toMatchObject({
      allowed: true,
      method: { kind: 'query' },
    })
    expect(checkApiCall(INDEX, 'tags.ensureTag', { name: 'x' }, 'admin')).toMatchObject({
      allowed: true,
      method: { kind: 'mutation' },
    })
  })

  it('refuses a path that is not in the catalogue', () => {
    const d = checkApiCall(INDEX, 'devices.imagined', {}, 'admin')
    expect(d).toMatchObject({ allowed: false })
    expect(JSON.stringify(d)).toContain('api_search')
  })

  it('refuses a subscription', () => {
    expect(checkApiCall(INDEX, 'events.watch', {}, 'admin')).toMatchObject({
      allowed: false,
      reason: expect.stringContaining('subscription'),
    })
  })

  it('refuses an admin method for a credential that is not admin', () => {
    expect(checkApiCall(INDEX, 'nodes.topology', {}, 'protected')).toMatchObject({
      allowed: false,
    })
    expect(checkApiCall(INDEX, 'devices.list', {}, 'protected')).toMatchObject({
      allowed: true,
    })
  })

  it('refuses methods that return or mint secret material', () => {
    expect(checkApiCall(INDEX, 'keychain.resolve', {}, 'admin')).toMatchObject({
      allowed: false,
    })
    expect(checkApiCall(INDEX, 'userManagement.getTotpSecretQr', {}, 'admin')).toMatchObject({
      allowed: false,
    })
    expect(checkApiCall(INDEX, 'streamBroker.regenerateRtspToken', {}, 'admin')).toMatchObject({
      allowed: false,
    })
  })

  it('refuses an input that carries a secret field, naming the field and not the value', () => {
    const d = checkApiCall(INDEX, 'tags.ensureTag', { cfg: { password: 'hunter2' } }, 'admin')
    expect(d).toMatchObject({ allowed: false })
    expect(JSON.stringify(d)).toContain('cfg.password')
    expect(JSON.stringify(d)).not.toContain('hunter2')
  })

  it('refuses a credential hidden in a value under an innocent key', () => {
    const d = checkApiCall(INDEX, 'tags.ensureTag', { name: 'rtsp://u:hunter2@h/x' }, 'admin')
    expect(d).toMatchObject({ allowed: false })
    expect(JSON.stringify(d)).not.toContain('hunter2')
  })

  it.each([
    ['pipelineOrchestrator.setAgentInferenceDevices', 'configure_node_detection'],
    ['pipelineOrchestrator.setAgentCapabilities', 'configure_node_detection'],
    ['deviceManager.setWrapperActive', 'configure_camera_functions'],
    ['deviceManager.setDisabled', 'configure_camera_functions'],
    ['privacyMask.setMask', 'configure_camera_functions'],
    ['privacyMask.setAudioEnabled', 'configure_camera_functions'],
    ['streamBroker.setDeviceAudioMute', 'configure_camera_functions'],
  ])('%s stays operator-only for the generic call, and says which tool to use', (path, tool) => {
    const decision = checkApiCall(INDEX, path, {}, 'admin')
    expect(decision).toMatchObject({ allowed: false, owner: tool })
    expect(JSON.stringify(decision)).toContain('operator-only')
  })

  it('names the curated tool, or says operator-only', () => {
    expect(checkApiCall(INDEX, 'addons.uninstallPackage', {}, 'admin')).toMatchObject({
      allowed: false,
      owner: 'configure_addon_uninstall',
    })
    expect(checkApiCall(INDEX, 'serverManagement.applyServerUpdate', {}, 'admin')).toMatchObject({
      allowed: false,
      owner: 'ops_update_apply',
    })
    const d = checkApiCall(INDEX, 'aiActions.runAction', {}, 'admin')
    expect(d).toMatchObject({ allowed: false, owner: null })
    expect(JSON.stringify(d)).toContain('operator')
  })

  it('names the right tool per kind of instance, not only the notification one (planning#1455)', () => {
    const d = checkApiCall(INDEX, 'integrationInstances.createInstance', { name: 'x' }, 'admin')
    expect(d).toMatchObject({ allowed: false })
    const reason = d.allowed ? '' : d.reason
    expect(reason).toContain('configure_create_exporter')
    expect(reason).toContain('configure_notification_target_upsert')
    expect(reason).toMatch(/admin UI/i)
  })

  it('sends the narrow adoption and exporter methods to their catalog tools', () => {
    for (const [path, tool] of [
      ['deviceManager.adoptionAdoptPicked', 'configure_adopt_devices'],
      ['deviceManager.adoptionRefresh', 'configure_refresh_adoption_candidates'],
      ['deviceManager.adoptionRefreshCandidates', 'configure_refresh_adoption_candidates'],
      ['integrations.createExportInstance', 'configure_create_exporter'],
    ] as const) {
      expect(checkApiCall(INDEX, path, {}, 'admin')).toMatchObject({ allowed: false, owner: tool })
    }
  })

  it('refuses a blocked method even when the input looks harmless or carries a pin', () => {
    for (const input of [{}, { deviceId: 5 }, { deviceId: 5, pin: '1234' }]) {
      const d = checkApiCall(INDEX, 'lockControl.unlock', input, 'admin')
      expect(d).toMatchObject({ allowed: false, owner: null })
      expect(JSON.stringify(d)).toContain('blocked')
    }
    for (const p of [
      'cover.open',
      'deviceManager.runDeviceAction',
      'nodes.executeQuery',
      'update.installUpdate',
      'backup.restore',
      'userManagement.deleteUser',
      'pipelineAnalytics.wipeAllAnalytics',
    ]) {
      expect(checkApiCall(INDEX, p, {}, 'admin'), p).toMatchObject({
        allowed: false,
      })
    }
  })

  it('refuses an unclassified mutation (default deny)', () => {
    const d = checkApiCall(INDEX, 'brandNewRouter.doThing', {}, 'admin')
    expect(d).toMatchObject({ allowed: false })
    expect(JSON.stringify(d)).toContain('not classified')
  })
})
