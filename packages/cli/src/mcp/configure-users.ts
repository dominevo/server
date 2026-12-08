/**
 * `configure_users`: who can sign in, and how well the accounts are secured.
 *
 * Read-only and admin-tier. It exists so an assistant can VERIFY that the admin account is
 * protected (a second factor or a passkey, the first-boot password changed, a break-glass account
 * kept apart) after the person did it in the admin UI. It never creates or changes a user and
 * never handles a password: the answer carries flags and counts only — no e-mail, no credential
 * id, no hash.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { McpContext, ToolTextResult } from './context.js'
import { ADMIN_ONLY_NOTE, noSessionResult, readQuery, type NoSessionResult } from './ops-hub.js'
import { readDefaultPasswordInUse, readPasskeyCount } from './setup-wizard-reads.js'
import { text } from './tool-result.js'

const UserRowsSchema = z.array(
  z.looseObject({
    id: z.string(),
    username: z.string(),
    isAdmin: z.boolean().optional(),
    totpEnabled: z.boolean().optional(),
    hasPassword: z.boolean().optional(),
    breakGlass: z.boolean().optional(),
    disabled: z.boolean().optional(),
  }),
)

export interface UserSecurityRow {
  readonly username: string
  readonly role: 'admin' | 'user'
  readonly breakGlass: boolean
  readonly disabled: boolean
  readonly hasPassword: boolean
  readonly hasTotp: boolean
  /** Null when the passkey list of this user could not be read. */
  readonly hasPasskey: boolean | null
}

export interface UsersSecurityResult {
  readonly status: 'ok'
  readonly users: readonly UserSecurityRow[]
  /** Null when the hub did not answer: never a guess. */
  readonly adminDefaultPasswordInUse: boolean | null
  readonly unavailable: { readonly [part: string]: string }
  readonly note: string
}

export interface UsersRefused {
  readonly status: 'refused'
  readonly reason: string
}

export async function readUsersSecurity(
  ctx: McpContext,
): Promise<UsersSecurityResult | UsersRefused | NoSessionResult> {
  const outcome = await ctx.hub()
  if (!outcome.ok) return noSessionResult(outcome)
  const { client, tier, adminHint } = outcome.connection
  if (tier !== 'admin') {
    return { status: 'refused', reason: ADMIN_ONLY_NOTE('userManagement.listUsers', adminHint) }
  }
  const unavailable: { [part: string]: string } = {}
  const [rows, defaultPassword] = await Promise.all([
    readQuery(client, 'userManagement.listUsers', undefined, UserRowsSchema),
    readDefaultPasswordInUse(client),
  ])
  if (!defaultPassword.ok) unavailable['defaultPassword'] = defaultPassword.reason
  if (!rows.ok) {
    unavailable['users'] = rows.reason
    return {
      status: 'ok',
      users: [],
      adminDefaultPasswordInUse: defaultPassword.ok ? defaultPassword.value : null,
      unavailable,
      note: 'The user list could not be read; an empty list here is not "no users".',
    }
  }
  const users = await Promise.all(
    rows.value.map(async (u): Promise<UserSecurityRow> => {
      const passkeys = await readPasskeyCount(client, u.id)
      if (!passkeys.ok) unavailable[`passkeys:${u.username}`] = passkeys.reason
      return {
        username: u.username,
        role: u.isAdmin === true ? 'admin' : 'user',
        breakGlass: u.breakGlass === true,
        disabled: u.disabled === true,
        hasPassword: u.hasPassword !== false,
        hasTotp: u.totpEnabled === true,
        hasPasskey: passkeys.ok ? passkeys.value > 0 : null,
      }
    }),
  )
  return {
    status: 'ok',
    users,
    adminDefaultPasswordInUse: defaultPassword.ok ? defaultPassword.value : null,
    unavailable,
    note: 'Flags only. Creating a user, changing a password, adding a second factor or a passkey is done by the person in the admin UI (System → Users & access); an assistant never handles them.',
  }
}

export function registerUserTools(server: McpServer, ctx: McpContext): void {
  server.tool(
    'configure_users',
    'List the users with their role, whether each is a break-glass account, has a second factor (authenticator code) and a passkey, and whether the first-boot admin password is still in use. Flags only: no e-mail, no password, no credential. Read-only; use it to check that the admin account is secured. Needs an admin `dominevo login` session.',
    {},
    async (): Promise<ToolTextResult> => text(await readUsersSecurity(ctx)),
  )
}
