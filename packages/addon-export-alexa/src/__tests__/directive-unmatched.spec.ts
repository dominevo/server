/** A directive no handler claims is answered INVALID_DIRECTIVE and logged, never silent. */
import {
  type ActionRunResult,
  type AddonContext,
  type ExportEntityApi,
  type IScopedLogger,
  instanceApiOverTargets,
  type TokenScope,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { AlexaAccessGate, type AlexaUserGrant } from '../access/access-gate.js'
import { ActionSceneExports } from '../action-scenes.js'
import {
  type DirectiveRouterDeps,
  dispatchDirective,
  type VerifiedDirectiveIdentity,
} from '../directive-router.js'
import { snapshotsOff, visionOff } from './helpers/allow-all-access.js'

const logger: IScopedLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  withTags: () => logger,
  child: () => logger,
}

const USERS: readonly AlexaUserGrant[] = [
  { userId: 'admin', isAdmin: true, scopes: [] },
  { userId: 'viewer', isAdmin: false, scopes: [] },
]
const LINK_SCOPES: readonly TokenScope[] = [
  { type: 'category', target: 'device', access: ['view', 'create'] },
]
const identity = (userId: string): VerifiedDirectiveIdentity => ({
  userId,
  username: userId,
  scopes: LINK_SCOPES,
})

function setup() {
  const run = vi.fn(
    async (_input: { actionId: string }): Promise<ActionRunResult> => ({
      runId: 'r',
      outcome: 'started',
    }),
  )
  const api: ExportEntityApi = {
    actions: {
      list: { query: async () => [{ id: 'internal:a', name: 'Open gate' }] },
      run: { mutate: run },
    },
    ...instanceApiOverTargets(() => []),
    notificationOutput: {
      send: { mutate: async () => ({ success: true }) },
    },
  }
  const exports = new ActionSceneExports(
    {
      api,
      logger,
      linkedUserIds: () => [],
      isAdminUser: async () => true,
      canPush: () => false,
      postAddOrUpdate: async () => true,
      postDelete: async () => true,
      persist: async () => undefined,
    },
    [{ actionId: 'internal:a', displayName: 'Open gate', addedAt: 1 }],
  )
  const ctx = {} as Partial<AddonContext> as AddonContext
  const gate = new AlexaAccessGate({
    listUserGrants: async () => USERS,
    getDeviceMeta: async () => null,
    logger,
  })
  const deps: DirectiveRouterDeps = {
    discovery: {
      ctx,
      logger,
      listExposed: async () => [],
      buildEndpoints: async () => [],
    },
    cameraStream: { ctx, logger, listExposed: () => [] },
    rtcSession: { ctx, logger, listExposed: () => [] },
    ptzPreset: { ctx, logger },
    powerController: { ctx, logger },
    brightnessController: { ctx, logger },
    ptzDirection: { ctx, logger },
    reportState: { ctx, logger },
    securityPanel: { ctx, logger },
    snapshotProvider: snapshotsOff().provider,
    vision: visionOff(),
    lockController: { ctx, logger },
    coverController: { ctx, logger, sendAsyncResponse: async () => true },
    climateController: { ctx, logger },
    fanController: { ctx, logger },
    mediaPlayerController: { ctx, logger },
    access: { gate, isExposed: () => true },
    afterDiscovery: () => {},
    actionScenes: { exports, api, logger },
  }
  return { deps, run }
}

const unknownDirective = (endpointId: string): unknown => ({
  directive: {
    header: {
      namespace: 'Alexa.Speaker',
      name: 'SomethingNew',
      messageId: 'm3',
      correlationToken: 'c3',
      payloadVersion: '3',
    },
    endpoint: { endpointId, scope: { type: 'BearerToken', token: 't' } },
    payload: {},
  },
})

describe('a directive nothing handles', () => {
  it('answers INVALID_DIRECTIVE and logs a warn tagged with the device', async () => {
    const { deps } = setup()
    const r = await dispatchDirective(unknownDirective('5478__dev'), deps, identity('admin'))
    const body = r.body as { event: { payload: { type?: string } } }
    expect(body.event.payload.type).toBe('INVALID_DIRECTIVE')
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unmatched'),
      expect.objectContaining({
        tags: { deviceId: 5478 },
        meta: { directive: 'Alexa.Speaker/SomethingNew' },
      }),
    )
  })
})
