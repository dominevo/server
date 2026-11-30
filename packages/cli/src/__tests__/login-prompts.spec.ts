/**
 * `dominevo login` prompts: a passkey-only account falls through to browser
 * approval, the username defaults to the saved session's, and every re-prompt
 * names the hub's refusal and the attempt (planning#835).
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { saveSession } from '@dominevo/develop'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Reply {
  readonly ok: boolean
  readonly json?: unknown
  readonly error?: string
}
const loginReplies: Reply[] = []
const textCalls: { message: string; defaultValue?: string }[] = []
const passwordMessages: string[] = []
const textAnswers: string[] = []
const passwordAnswers: string[] = []
const approvals: { server: string }[] = []
const loginBodies: string[] = []

vi.mock('../http/hub-http.js', () => ({
  hubRequest: async (url: string, init: { body?: string }): Promise<unknown> => {
    const procedure = url.split('/trpc/')[1]?.split('?')[0]
    if (procedure === 'auth.login') loginBodies.push(String(init.body ?? ''))
    const reply =
      procedure === 'auth.login'
        ? loginReplies.shift()
        : { ok: true, json: { success: true, revoked: 0 } }
    if (reply === undefined || !reply.ok) {
      return {
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: async () => reply?.error ?? 'Invalid credentials',
      }
    }
    const text = JSON.stringify([{ result: { data: { json: reply.json } } }])
    return { ok: true, status: 200, statusText: 'OK', text: async () => text }
  },
}))

vi.mock('../commands/login-approval.js', () => ({
  loginWithApproval: async (opts: { server: string }): Promise<unknown> => {
    approvals.push({ server: opts.server })
    return {
      server: opts.server,
      username: 'admin',
      isAdmin: true,
      sessionFile: '/x',
    }
  },
}))

vi.mock('@clack/prompts', () => ({
  intro: () => undefined,
  outro: () => undefined,
  log: { info: () => undefined, warn: () => undefined },
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  isCancel: () => false,
  cancel: () => undefined,
  text: async (o: { message: string; defaultValue?: string }) => {
    textCalls.push({
      message: o.message,
      ...(o.defaultValue !== undefined ? { defaultValue: o.defaultValue } : {}),
    })
    return textAnswers.shift() ?? o.defaultValue ?? ''
  },
  password: async (o: { message: string }) => {
    passwordMessages.push(o.message)
    return passwordAnswers.shift() ?? 'pw'
  },
  select: async () => '',
}))

import { loginCommand } from '../commands/auth.js'

const SERVER = 'https://hub.example.test:4443'
const OK: Reply = {
  ok: true,
  json: { token: 'a.b.c', user: { id: '1', username: 'admin', isAdmin: true } },
}

describe('dominevo login prompts', () => {
  let home: string
  const realHome = process.env['HOME']
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-prompts-'))
    process.env['HOME'] = home
    loginReplies.length = 0
    textCalls.length = 0
    passwordMessages.length = 0
    textAnswers.length = 0
    passwordAnswers.length = 0
    approvals.length = 0
    loginBodies.length = 0
  })
  afterEach(() => {
    if (realHome === undefined) delete process.env['HOME']
    else process.env['HOME'] = realHome
    fs.rmSync(home, { recursive: true, force: true })
  })

  it('a passkey-only account is handed to browser approval, not refused', async () => {
    loginReplies.push({
      ok: true,
      json: {
        token: 'challenge',
        user: { id: '1', username: 'admin' },
        secondFactors: ['passkey'],
      },
    })
    await loginCommand({ server: SERVER, username: 'admin', password: 'pw' })
    expect(approvals).toEqual([{ server: SERVER }])
  })

  it("the username prompt defaults to the saved session's username", async () => {
    saveSession({
      server: SERVER,
      username: 'gianluca',
      tokenId: '',
      token: 't',
      scopes: [],
      createdAt: 1,
    })
    loginReplies.push(OK)
    await loginCommand({ server: SERVER })
    const prompt = textCalls.find((c) => c.message.startsWith('Username'))
    expect(prompt?.defaultValue).toBe('gianluca')
  })

  it('a re-prompt names the refusal, the user and the attempt', async () => {
    loginReplies.push({ ok: false }, OK)
    passwordAnswers.push('wrong', 'right')
    await loginCommand({ server: SERVER, username: 'admin' })
    const retry = passwordMessages[1] ?? ''
    expect(retry).toContain('Invalid credentials for admin')
    expect(retry).toContain('attempt 2/3')
    expect(retry).toContain(':user')
  })

  it('`:user` at the retry prompt re-asks the username', async () => {
    loginReplies.push({ ok: false }, OK)
    passwordAnswers.push('wrong', ':user', 'right')
    textAnswers.push('other')
    await loginCommand({ server: SERVER, username: 'admin' })
    expect(JSON.parse(loginBodies[1] ?? '{}')['0'].json.username).toBe('other')
  })
})
