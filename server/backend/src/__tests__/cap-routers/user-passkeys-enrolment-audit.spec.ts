/**
 * A passkey an administrator registers for a user through the `user-passkeys` capability leaves the
 * same `passkey-enrolled` row as one the user adds (planning#1625). Before, only
 * `auth.finishOwnPasskeyRegistration` wrote it, so the other way to plant a credential was silent.
 *
 * The router is the one the hub serves (`buildRuntimeCapRouters`), and the row goes through the
 * real audit log. Both ways the hub reaches the provider are covered: registered in this process,
 * and behind the proxy of a forked runner.
 *
 * Disarm: build the admin procedure without `passkeyAuditedAdminProcedure` and the row cases fail.
 */
import { CapabilityRegistry } from '@dominevo/server/system'
import {
  type IScopedLogger,
  userManagementCapability,
  userPasskeysCapability,
} from '@dominevo/types'
import type { AnyRouter } from '@trpc/server'
import { describe, expect, it } from 'vitest'
import { buildRuntimeCapRouters } from '../../api/trpc/cap-router-runtime.js'
import { trpcRouter } from '../../api/trpc/trpc.middleware.js'
import type { TrpcContext } from '../../api/trpc/trpc.context.js'
import { sessionHarness } from '../../auth/__tests__/session-test-harness.js'
import { DEFAULT_AUTH_NETWORK_POLICY } from '../../auth/auth-network-policy.js'
import { makeCtx } from './harness.js'

const RESPONSE = { id: 'raw-attestation-secret' }
const INPUT = { userId: 'u-ann', response: RESPONSE, label: 'work laptop' }

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

type Finish = () => Promise<{ success: true; credentialId: string }>
interface PasskeysCaller {
  finishRegistration(input: unknown): Promise<unknown>
  listPasskeys(input: unknown): Promise<unknown>
}

function setup(where: 'in this process' | 'in a forked runner', finish: Finish) {
  const h = sessionHarness([
    { id: 'u-root', username: 'root', isAdmin: true, password: 'pw' },
    { id: 'u-ann', username: 'ann', isAdmin: false, password: 'pw' },
  ])
  const provider = { finishRegistration: finish, listPasskeys: async () => [] }
  const registry = new CapabilityRegistry(logger)
  registry.ready()
  registry.declareCapability(userManagementCapability)
  registry.declareCapability(userPasskeysCapability)
  registry.registerProvider('user-management', 'local-auth', h.userManagement)
  if (where === 'in this process') registry.registerProvider('user-passkeys', 'auth', provider)
  const routers = buildRuntimeCapRouters({
    capabilityRegistry: registry,
    moleculer: { createCapabilityProxy: () => provider },
    serverProviders: {},
    network: DEFAULT_AUTH_NETWORK_POLICY,
    logger,
  })
  // Mounted under its name, as the app router does: the audited path is the full one. The value is
  // built at runtime, so its type is stated here and nowhere else.
  const app = trpcRouter({ userPasskeys: routers['userPasskeys'] as AnyRouter })
  const router = app as unknown as {
    createCaller(ctx: TrpcContext): { readonly userPasskeys: PasskeysCaller }
  }
  const callerOf = (id: string, role: 'admin' | 'user') =>
    router.createCaller({
      ...makeCtx(role, { id, username: id }),
      req: {
        headers: { 'user-agent': 'console/1.0' },
        socket: { remoteAddress: '192.0.2.20' },
      } as unknown as TrpcContext['req'],
    }).userPasskeys
  return { h, callerOf }
}

const enrolled: Finish = async () => ({ success: true, credentialId: 'pk-9' })

describe.each([
  'in this process',
  'in a forked runner',
] as const)('a passkey registered by an administrator, provider %s', (where) => {
  it('writes one passkey-enrolled row about the user, naming who did it', async () => {
    const { h, callerOf } = setup(where, enrolled)
    await expect(callerOf('u-root', 'admin').finishRegistration(INPUT)).resolves.toEqual({
      success: true,
      credentialId: 'pk-9',
    })
    const rows = await h.auditLog.list({ userId: 'u-ann' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      action: 'passkey-enrolled',
      credentialId: 'pk-9',
      ip: '192.0.2.20',
      detail: { client: 'console/1.0', by: 'u-root' },
    })
    expect(JSON.stringify(rows)).not.toContain(RESPONSE.id)
  })
})

describe('no row without a passkey', () => {
  it('a registration the provider refuses, a refused caller and a read write nothing', async () => {
    const failing = setup('in this process', async () => {
      throw new Error('challenge mismatch')
    })
    await expect(failing.callerOf('u-root', 'admin').finishRegistration(INPUT)).rejects.toThrow()
    expect(await failing.h.auditLog.list({ userId: 'u-ann' })).toEqual([])

    const { h, callerOf } = setup('in this process', enrolled)
    await expect(callerOf('u-ann', 'user').finishRegistration(INPUT)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await callerOf('u-root', 'admin').listPasskeys({ userId: 'u-ann' })
    expect(await h.auditLog.list({ userId: 'u-ann' })).toEqual([])
  })
})
