/**
 * `auth.mintSocketTicket` (planning#1247): the mint asks what the upgrade asks,
 * and what it mints the upgrade redeems.
 *
 * Disarm check ("a caller without the feature"): remove the
 * `authorizeAddonBearer` call in `auth-socket-ticket.procedures.ts` → the
 * non-admin row goes red.
 */
import type { AddonDataPlaneEndpoint } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createSocketTicketStore } from '../auth/socket-ticket-store.js'
import { createSocketTicketProcedures } from '../api/core/auth-socket-ticket.procedures.js'
import { trpcRouter } from '../api/trpc/trpc.middleware.js'
import { makeCtx } from './cap-routers/harness.js'

const TERMINAL: AddonDataPlaneEndpoint = {
  prefix: 'terminal',
  access: 'authenticated',
  feature: 'net-tools.use',
  websocket: true,
  baseUrl: 'http://127.0.0.1:1',
  secret: 's',
}
const PLAIN: AddonDataPlaneEndpoint = { ...TERMINAL, prefix: 'files', websocket: undefined }

function rig() {
  const tickets = createSocketTicketStore(() => 1000)
  const endpoints = [TERMINAL, PLAIN]
  const registry = {
    match: (addonId: string, subPath: string) => {
      if (addonId !== 'net-tools') return null
      const endpoint = endpoints.find((e) => `/${e.prefix}` === `/${subPath.replace(/^\/+/, '')}`)
      return endpoint === undefined ? null : { addonId, endpoint, rest: '/' }
    },
  }
  const router = trpcRouter(createSocketTicketProcedures({ tickets, registry }))
  const as = (role: 'admin' | 'user') =>
    router.createCaller(makeCtx(role, { credentialId: 'c-1', auditTag: 'session' }))
  return { tickets, as }
}

describe('auth.mintSocketTicket', () => {
  it('mints a ticket the upgrade can redeem once, for that route', async () => {
    const { tickets, as } = rig()
    const { ticket, expiresAt } = await as('admin').mintSocketTicket({
      addonId: 'net-tools',
      prefix: 'terminal',
    })
    expect(expiresAt).toBeGreaterThan(1000)
    const redeemed = tickets.redeem(ticket, { addonId: 'net-tools', prefix: 'terminal' })
    expect(redeemed.ok && redeemed.principal.subjectId).toBe('user-admin')
    expect(tickets.redeem(ticket, { addonId: 'net-tools', prefix: 'terminal' }).ok).toBe(false)
  })

  it('refuses a caller who would not pass the route (no net-tools.use)', async () => {
    const { as } = rig()
    await expect(
      as('user').mintSocketTicket({ addonId: 'net-tools', prefix: 'terminal' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('refuses a route that is not a websocket route or does not exist', async () => {
    const { as } = rig()
    await expect(
      as('admin').mintSocketTicket({ addonId: 'net-tools', prefix: 'files' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      as('admin').mintSocketTicket({ addonId: 'other', prefix: 'terminal' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
