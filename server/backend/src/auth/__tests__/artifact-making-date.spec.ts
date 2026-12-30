/**
 * The answers of an id whose body is still being made (D1334), as a phone gets them: the hub's own
 * plane route, its verifier, its proxy and the real artifact plane behind it. The phone measures
 * `giveUpAtMs` against the `Date` of the answer, never against its own clock.
 */
import type { AddonDataPlaneEndpoint, IScopedLogger } from '@dominevo/types'
import { createAddonDataPlaneFacility, DataPlaneRegistry } from '@dominevo/server/system'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createArtifactPlane } from '../../../../../packages/system/src/builtins/artifacts/artifact-plane.js'
import { ArtifactUploadTickets } from '../../../../../packages/system/src/builtins/artifacts/artifact-tickets.js'
import { makeWorld } from '../../../../../packages/system/src/builtins/artifacts/__tests__/support.js'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { createDataPlaneServer } from '../../api/data-plane/serve-data-plane.js'
import { agentFromPrincipal } from '../../api/trpc/trpc.context.js'
import {
  DEVICE_CREDENTIAL_RATE,
  LIVE_MEDIA_RATE,
  PUBLIC_PLANE_FAILURE_RATE,
  TALK_MEDIA_RATE,
} from '../addon-route-auth.js'
import { createRateLimiter } from '../auth-rate-limit.js'
import { createPersonTickets } from '../person-tickets.js'
import { adminSession, fakeVerifier } from './fake-credential-verifier.js'

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

const open: (() => Promise<void>)[] = []
beforeEach(async () => {
  await installPolicy()
})
afterEach(async () => {
  removePolicy()
  await Promise.all(open.splice(0).map((close) => close()))
})

async function hub() {
  const registry = new DataPlaneRegistry()
  const facility = createAddonDataPlaneFacility({
    addonId: 'artifacts',
    logger,
    sink: { set: (id, eps: readonly AddonDataPlaneEndpoint[]) => registry.registerAddon(id, eps) },
  })
  open.push(() => facility.dispose())
  const world = await makeWorld()
  world.clock = Date.now()
  const plane = createArtifactPlane({
    service: world.service,
    tickets: new ArtifactUploadTickets(() => world.clock),
    logger,
  })
  await facility.dataPlane.serve({ prefix: 'a', access: 'viewer', handler: plane.handler })
  const serve = createDataPlaneServer({
    verifier: fakeVerifier({ admin: adminSession() }),
    lookup: () => ({ getAncestors: () => [], getType: () => null, getLocation: () => null }),
    clientOf: () => 'client',
    limiters: {
      publicPlane: createRateLimiter(PUBLIC_PLANE_FAILURE_RATE),
      deviceCredential: createRateLimiter(DEVICE_CREDENTIAL_RATE),
      live: createRateLimiter(LIVE_MEDIA_RATE),
      talk: createRateLimiter(TALK_MEDIA_RATE),
    },
    people: {
      tickets: createPersonTickets(),
      contextOf: async (principal) => ({ user: agentFromPrincipal(principal) }),
    },
    logger,
  })
  const app = Fastify()
  app.all<{ Params: { '*': string } }>('/addon/artifacts/*', async (request, reply) => {
    const forwardSubPath = request.params['*']
    const match = registry.match('artifacts', forwardSubPath)
    if (match === null) throw new Error('no plane')
    return serve(request, reply, { addonId: 'artifacts', match, forwardSubPath })
  })
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  open.push(() => app.close())
  return {
    world,
    ask: (id: string, method = 'GET') =>
      fetch(`${base}/addon/artifacts/a/${id}`, {
        method,
        headers: { authorization: 'Bearer admin' },
      }),
  }
}

/** The instant of the answer, to the second a `Date` header has. */
function dateOf(res: Response): number {
  const date = res.headers.get('date')
  if (date === null) throw new Error(`no Date header on a ${String(res.status)}`)
  return Date.parse(date)
}

describe('an id whose body is still being made, asked through the hub', () => {
  it.each([
    'GET',
    'HEAD',
  ])('%s: the 425 and the 410 carry the instant they were given', async (method) => {
    const { world, ask } = await hub()
    const reserved = await world.service.reservations.reserve({
      owner: { addonId: 'nc', kind: 'nc-media', recordId: 'ncm_1' },
      read: { kind: 'users', userIds: ['alice'] },
      createdBy: 'notification-center',
      deviceId: 12,
      mime: 'image/gif',
      readyAtMs: world.clock + 8_000,
      giveUpAtMs: world.clock + 53_000,
    })
    if (reserved === null) throw new Error('not reserved')
    const before = Date.now()
    const making = await ask(reserved, method)
    expect(making.status).toBe(425)
    expect(Math.abs(dateOf(making) - before)).toBeLessThan(5_000)
    if (method === 'GET') {
      expect(await making.json()).toMatchObject({
        state: 'making',
        giveUpAtMs: world.clock + 53_000,
      })
    }
    world.clock += 53_000
    const gone = await ask(reserved, method)
    expect(gone.status).toBe(410)
    expect(Math.abs(dateOf(gone) - before)).toBeLessThan(5_000)
  })
})
