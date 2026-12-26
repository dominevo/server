/**
 * POST /api/notify (planning#1259 S2.5): a scoped token posts, an unscoped one is 403, a wrong
 * magic code is 401 and the 61st failure of a minute is 429, a code is never logged or echoed, and
 * a refused image is a 422 the provider turned into "no post".
 *
 * Disarm: hard-code `isAdmin: true` for a token -> the narrow-token case fails; drop the `authorize` call -> the unscoped-403 case fails; drop `guardPublicPlane` -> the
 * 429 case fails; log the body or the bearer -> the log case fails.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  type CapCaller,
  GROUP_MAGIC_CODE_CALLER_ID,
  type GroupMessage,
  type INotificationGroupsProvider,
  judgeNotificationBlocks,
  type TokenScope,
  userError,
} from '@dominevo/types'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PUBLIC_PLANE_FAILURE_RATE } from '../../auth/addon-route-auth.js'
import { createRateLimiter } from '../../auth/auth-rate-limit.js'
import {
  adminSession,
  fakeVerifier,
  mintedToken,
} from '../../auth/__tests__/fake-credential-verifier.js'
import { NOTIFY_PATH, registerNotifyRoute } from '../notify-route.js'

const POST_SCOPE: TokenScope = {
  type: 'capability',
  target: 'notification-groups',
  access: ['create'],
}
const OTHER_SCOPE: TokenScope = { type: 'capability', target: 'user-management', access: ['view'] }
const GOOD_CODE = 'ngc_the-right-code-0123456789'
const SUMMARY = { sent: 2, failed: 0, skipped: 0, pending: 0 }

interface Call {
  readonly groupId?: string | undefined
  readonly magicCode?: string | undefined
  readonly caller: CapCaller
  readonly imageUrl?: string | undefined
  readonly message: GroupMessage
}

let app: FastifyInstance
let calls: Call[]
let logs: string[]
let refuseWith: Error | null

function provider(): INotificationGroupsProvider {
  const refused = (code: string): never => {
    throw userError(code, undefined, code)
  }
  const unused = async (): Promise<never> => {
    throw new Error('not part of this spec')
  }
  return {
    post: async (input) => {
      calls.push({
        groupId: input.groupId,
        magicCode: input.magicCode,
        caller: input.caller,
        imageUrl: input.message.imageUrl,
        message: input.message,
      })
      if (refuseWith !== null) throw refuseWith
      if (input.magicCode !== undefined && input.magicCode !== GOOD_CODE) {
        return refused('notification-group.bad-code')
      }
      if (input.message.imageUrl?.startsWith('http://') === true) {
        return refused('notification-group.image-refused')
      }
      return SUMMARY
    },
    history: unused,
    presets: unused,
    requestImageUpload: unused,
    importImageUrl: unused,
    setImage: unused,
    setImageCrop: unused,
    clearImage: unused,
    revealMagicCode: unused,
    rotateMagicCode: unused,
    revokeMagicCode: unused,
    listOwn: unused,
    createOwn: unused,
    updateOwn: unused,
    deleteOwn: unused,
    listOwnNotifiers: unused,
    createOwnNotifier: unused,
    updateOwnNotifier: unused,
    deleteOwnNotifier: unused,
    testOwnNotifier: unused,
  }
}

beforeEach(async () => {
  calls = []
  logs = []
  refuseWith = null
  app = Fastify()
  const sink = (level: string) => (message: string, context?: unknown) => {
    logs.push(`${level} ${message} ${JSON.stringify(context ?? {})}`)
  }
  registerNotifyRoute(app, {
    verifier: fakeVerifier({
      'scoped-token': mintedToken([POST_SCOPE]),
      'unscoped-token': mintedToken([OTHER_SCOPE]),
      'whole-token': mintedToken(['*']),
      'admin-session': adminSession(),
    }),
    groups: () => provider(),
    limiter: createRateLimiter(PUBLIC_PLANE_FAILURE_RATE),
    clientOf: () => '203.0.113.9',
    logger: { info: sink('info'), warn: sink('warn') },
  })
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

function post(payload: Record<string, unknown>, bearer?: string) {
  return app.inject({
    method: 'POST',
    url: NOTIFY_PATH,
    payload,
    ...(bearer === undefined ? {} : { headers: { authorization: `Bearer ${bearer}` } }),
  })
}

describe('POST /api/notify with a token', () => {
  it('lets a token scoped to post do it, attributed to its user', async () => {
    const res = await post({ groupId: 'g1', body: 'hi' }, 'scoped-token')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(SUMMARY)
    expect(calls).toEqual([
      expect.objectContaining({
        groupId: 'g1',
        caller: { userId: 'u-1', isAdmin: false, viaToken: true },
      }),
    ])
  })

  it('never lifts a narrowly scoped token to administrator, and a whole-scope token is one', async () => {
    await post({ groupId: 'g1', body: 'hi' }, 'scoped-token')
    await post({ groupId: 'g1', body: 'hi' }, 'whole-token')
    expect(calls.map((call) => call.caller.isAdmin)).toEqual([false, true])
  })

  it('refuses a token without the scope, 403, and posts nothing', async () => {
    const res = await post({ groupId: 'g1', body: 'hi' }, 'unscoped-token')
    expect(res.statusCode).toBe(403)
    expect(calls).toEqual([])
    expect(logs.some((l) => l.includes('not-permitted'))).toBe(true)
  })

  it('refuses an unknown token 401 and no credential 401', async () => {
    expect((await post({ groupId: 'g1', body: 'hi' }, 'nope')).statusCode).toBe(401)
    expect((await post({ groupId: 'g1', body: 'hi' })).statusCode).toBe(401)
    expect(calls).toEqual([])
  })

  it('takes an administrator session too', async () => {
    expect((await post({ groupId: 'g1', body: 'hi' }, 'admin-session')).statusCode).toBe(200)
  })

  it('answers 422 for a refused image and never echoes more than the reason', async () => {
    const res = await post(
      { groupId: 'g1', body: 'hi', imageUrl: 'http://example.com/a.png' },
      'scoped-token',
    )
    expect(res.statusCode).toBe(422)
    expect(res.body).not.toContain('example.com')
  })

  it('answers 400 for a body with both or neither of groupId and magicCode', async () => {
    expect((await post({ body: 'hi' }, 'scoped-token')).statusCode).toBe(400)
    expect(
      (await post({ groupId: 'g', magicCode: 'c', body: 'hi' }, 'scoped-token')).statusCode,
    ).toBe(400)
  })
})

describe('POST /api/notify with a magic code', () => {
  it('posts for the right code, as the system caller the provider honours', async () => {
    const res = await post({ magicCode: GOOD_CODE, body: 'hi' })
    expect(res.statusCode).toBe(200)
    expect(calls[0]).toMatchObject({
      magicCode: GOOD_CODE,
      caller: { userId: GROUP_MAGIC_CODE_CALLER_ID, isAdmin: false },
    })
  })

  it('answers a wrong code 401, and the 61st failure of the minute 429 without looking at the code', async () => {
    for (let i = 0; i < PUBLIC_PLANE_FAILURE_RATE.max; i += 1) {
      expect((await post({ magicCode: `ngc_wrong-${i}`, body: 'hi' })).statusCode).toBe(401)
    }
    const spent = await post({ magicCode: GOOD_CODE, body: 'hi' })
    expect(spent.statusCode).toBe(429)
    expect(spent.headers['retry-after']).toBeDefined()
    // The 61st never reached the provider: the 60 wrong codes did, the right one did not.
    expect(calls).toHaveLength(PUBLIC_PLANE_FAILURE_RATE.max)
    expect(calls.some((c) => c.magicCode === GOOD_CODE)).toBe(false)
  })

  it('never writes the code or a token to a log line or an answer', async () => {
    await post({ magicCode: GOOD_CODE, body: 'hi' })
    await post({ magicCode: 'ngc_wrong-secret-value', body: 'hi' })
    await post({ groupId: 'g1', body: 'hi' }, 'unscoped-token')
    expect(logs.length).toBeGreaterThan(1)
    for (const secret of [GOOD_CODE, 'ngc_wrong-secret-value', 'unscoped-token', 'scoped-token']) {
      expect(logs.filter((l) => l.includes(secret))).toEqual([])
    }
    const refused = await post({ magicCode: 'ngc_wrong-secret-value', body: 'hi' })
    expect(refused.body).not.toContain('ngc_wrong-secret-value')
  })

  it('refuses a request that carries both a token and a code', async () => {
    const res = await post({ magicCode: GOOD_CODE, body: 'hi' }, 'scoped-token')
    expect(res.statusCode).toBe(400)
    expect(calls).toEqual([])
  })
})

describe('the request the documentation shows', () => {
  // The curl recipes of docs/architecture/notifications.md, read from the page itself: a body the
  // route does not take (a nested `message`) is a 400 here, so the page cannot drift from the route.
  const page = readFileSync(
    resolve(import.meta.dirname, '../../../../../docs/architecture/notifications.md'),
    'utf8',
  )
  const start = page.indexOf('### The outside door')
  const section = page.slice(start, page.indexOf('\n### ', start + 10))
  const recipes = [...section.matchAll(/-d (['"])([\s\S]+?)\1\s*$/gm)]

  function documented(kind: '"body"' | 'magicCode' | '"blocks"'): Record<string, unknown> {
    const recipe = recipes.find((m) => (m[2] ?? '').includes(kind))
    if (recipe === undefined) throw new Error(`no documented ${kind} request`)
    const text = (recipe[2] ?? '')
      .replaceAll('\\"', '"')
      .replace('$(cat ~/.dominevo/group.code)', GOOD_CODE)
      .replace('<group id>', 'g1')
    return JSON.parse(text)
  }

  it('posts with a token, exactly the body the page shows', async () => {
    const res = await post(documented('"body"'), 'scoped-token')
    expect(res.statusCode).toBe(200)
    expect(calls[0]).toMatchObject({ groupId: 'g1' })
  })

  it('posts with a magic code, exactly the body the page shows', async () => {
    const res = await post(documented('magicCode'))
    expect(res.statusCode).toBe(200)
    expect(calls[0]).toMatchObject({ magicCode: GOOD_CODE })
  })

  it('posts a list, exactly the blocks the page shows, and the judge takes them', async () => {
    const res = await post(documented('"blocks"'), 'scoped-token')
    expect(res.statusCode).toBe(200)
    expect(judgeNotificationBlocks(calls[0]?.message.blocks)).toMatchObject({ ok: true })
  })
})

describe('blocks at the outside door (planning#1607)', () => {
  const blocks = [
    { kind: 'list', sections: [{ rows: [{ title: 'Nightly copy', value: 'done' }] }] },
  ]

  it('reach the group as sent, and the body may be left out beside them', async () => {
    expect((await post({ groupId: 'g1', body: 'hi', blocks }, 'scoped-token')).statusCode).toBe(200)
    expect((await post({ magicCode: GOOD_CODE, blocks })).statusCode).toBe(200)
    expect(calls.map((call) => call.message)).toEqual([
      { body: 'hi', blocks },
      { body: '', blocks },
    ])
  })

  it('a post with neither body nor blocks, or whose blocks are no array, is a 400', async () => {
    expect((await post({ groupId: 'g1' }, 'scoped-token')).statusCode).toBe(400)
    expect((await post({ groupId: 'g1', body: '' }, 'scoped-token')).statusCode).toBe(400)
    expect((await post({ groupId: 'g1', body: 'x', blocks: 'x' }, 'scoped-token')).statusCode).toBe(
      400,
    )
    expect(calls).toEqual([])
  })

  it('a refusal of the blocks is a 422 that says what is wrong and where', async () => {
    refuseWith = userError(
      'notification-group.blocks-refused',
      { reason: 'unknown-block: blocks.0' },
      'The blocks were not accepted (unknown-block: blocks.0); nothing was posted',
    )
    const res = await post({ groupId: 'g1', body: 'x', blocks }, 'scoped-token')
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toContain('unknown-block: blocks.0')
  })
})
