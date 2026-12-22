/**
 * Every directive that gets past authorization logs ONE `alexa directive: answered` line:
 * total / auth / dispatch milliseconds, and for a media player the device command
 * (`mutateMs`) and the state read-back (`reportMs`). The clock is injected: no real time.
 */
import type { AddonContext, AddonHttpReply, AddonHttpRequest, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { DirectiveRouterDeps } from '../directive-router.js'
import { CAP_MEDIA_PLAYER } from '../endpoints/adapters/media-player-model.js'
import { buildRoutes, type HttpRouteDeps } from '../http-server.js'
import { allowAllAccess, snapshotsOff, visionOff } from './helpers/allow-all-access.js'

interface Line {
  readonly message: string
  readonly tags: unknown
  readonly meta: Record<string, unknown>
}

const VERIFIED = {
  userId: 'u1',
  username: 'op',
  scopes: [{ type: 'category', target: 'device', access: ['view', 'create'] }],
}

function jwt(): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'HS256' })}.${part({})}.sig`
}

async function run(options: { mutateMs: number; reportMs: number; failCommand?: boolean }) {
  const lines: Line[] = []
  let t = 1000
  const logger: IScopedLogger = {
    debug() {},
    info(message, extras) {
      lines.push({ message, tags: extras?.tags, meta: { ...(extras?.meta ?? {}) } })
    },
    warn() {},
    error() {},
    child: () => logger,
    withTags: () => logger,
  }
  const api = {
    userManagement: { oauthVerifyAccessToken: { query: async () => VERIFIED } },
    deviceStatus: { getStatus: { query: async () => ({ online: true }) } },
    deviceManager: {
      getBindings: { query: async () => ({ entries: [{ capName: CAP_MEDIA_PLAYER }] }) },
    },
    mediaPlayer: {
      turnOn: {
        mutate: async () => {
          t += options.mutateMs
          if (options.failCommand === true) throw new Error('ir blaster offline')
        },
      },
    },
    deviceState: {
      getCapSlice: {
        query: async () => {
          t += options.reportMs
          return {}
        },
      },
    },
  }
  const ctx = { api } as never as AddonContext
  const directiveDeps: DirectiveRouterDeps = {
    discovery: { ctx, logger, listExposed: async () => [], buildEndpoints: async () => [] },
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
    access: allowAllAccess({ userIds: ['u1'] }),
    afterDiscovery: () => {},
  }
  const deps: HttpRouteDeps = {
    ctx,
    logger,
    now: () => t,
    resolveSkill: () => ({
      id: 'export-alexa',
      getSettings: () =>
        ({ enforceIngressToken: false, ingressToken: '', expectedAudience: 'skill' }) as never,
      directiveDeps,
      hasLinkedUser: () => false,
      isDefaultSkill: () => true,
      lwaTokensCallbackDeps: {} as never,
    }),
    snapshotRoute: {} as never,
    publicEndpoint: async () => ({ ok: true, origin: 'https://hub.example.org' }),
    knownOrigins: async () => ({ ok: true, origins: new Set<string>() }),
  }
  const route = buildRoutes(deps).find((r) => r.path === '/directive')
  const reply = {
    code: () => reply,
    send: () => reply,
  }
  const body = {
    directive: {
      header: {
        namespace: 'Alexa.PowerController',
        name: 'TurnOn',
        messageId: 'msg-1',
        payloadVersion: '3',
      },
      endpoint: { endpointId: '5478__dev', scope: { type: 'BearerToken', token: jwt() } },
      payload: {},
    },
  }
  await route?.handler(
    { body, headers: {} } as never as AddonHttpRequest,
    reply as never as AddonHttpReply,
  )
  return lines
}

describe('alexa directive: answered', () => {
  it('reports total, auth, dispatch, the device command and the read-back, tagged with the device', async () => {
    const lines = await run({ mutateMs: 400, reportMs: 90 })
    const answered = lines.filter((l) => l.message === 'alexa directive: answered')
    expect(answered).toHaveLength(1)
    expect(answered[0]?.tags).toEqual({ deviceId: 5478 })
    expect(answered[0]?.meta).toMatchObject({
      namespace: 'Alexa.PowerController',
      name: 'TurnOn',
      endpointId: '5478__dev',
      messageId: 'msg-1',
      outcome: 'success',
      totalMs: 490,
      authMs: 0,
      dispatchMs: 490,
      mutateMs: 400,
      reportMs: 90,
    })
    const arrived = lines.find((l) => l.message === 'alexa directive: arrived')
    expect(arrived?.meta).toMatchObject({ messageId: 'msg-1' })
  })

  it('names the error type when the device command fails', async () => {
    const lines = await run({ mutateMs: 250, reportMs: 0, failCommand: true })
    const answered = lines.find((l) => l.message === 'alexa directive: answered')
    expect(answered?.meta).toMatchObject({ outcome: 'ENDPOINT_UNREACHABLE', mutateMs: 250 })
    expect(answered?.meta).not.toHaveProperty('reportMs')
  })
})
