/**
 * `personalDeviceSelf.callPass` (D1336): the pass of a doorbell call for the signed-in app, over the
 * real capability router, procedure gate and caller stamp, and the same call service, mint and
 * verifier as the `call-live` route.
 *
 * Disarm: drop `isSignedInPerson` -> "a credential that is not a signed-in person" fails; drop the
 * ownership question -> "not this installation's device" fails; answer the call in the method ->
 * "never answers" fails; mint outside the call's grant -> "one grant" fails; drop the answerer's
 * hang-up from `decline` -> "hangs up" fails; hang up for any phone -> "did not answer" fails.
 */
import {
  type PersonalDeviceCallPassResult,
  PersonalDeviceCallPassResultSchema,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildCallPassMethod } from '../../../../../packages/system/src/builtins/personal-devices/call/call-live-wiring.js'
import { buildCallReplies } from '../../../../../packages/system/src/builtins/personal-devices/call/doorbell-call-wiring.js'
import { buildMountedCapRouterForTest } from '../../__tests__/cap-routers/harness.js'
import { formatTrpcError } from '../../api/trpc/cap-route-error-formatter.js'
import type { AuthenticatedAgent } from '../../api/trpc/trpc.context.js'
import { agentFromPrincipal } from '../../api/trpc/trpc.context.js'
import {
  ALICE_PHONE,
  ALICE_TABLET,
  BOB_PHONE,
  CAMERA,
  CARL_PHONE,
  callPassWorld,
  settle,
} from './call-pass-world.js'

afterEach(() => vi.useRealTimers())

const installationOf = (deviceId: number): string => `install-${deviceId}`

/** A person's grants row: the named devices and nothing else. */
const grantOf = (...deviceIds: readonly number[]) => [
  {
    type: 'grants' as const,
    items: deviceIds.map((deviceId) => ({ kind: 'device' as const, deviceId })),
  },
]

/** The camera of the doorbell and each person's own phones. */
const GRANTS: Readonly<Record<string, readonly number[]>> = {
  alice: [CAMERA, ALICE_PHONE, ALICE_TABLET],
  bob: [CAMERA, BOB_PHONE],
  carl: [CAMERA, CARL_PHONE],
}

async function methodWorld() {
  const world = await callPassWorld()
  for (const person of world.people) person.scopes = grantOf(...(GRANTS[person.id] ?? []))
  const directory = { fails: false }
  const method = buildCallPassMethod({
    logger: world.logger,
    calls: world.calls,
    ports: world.passPorts,
    isOwnInstallation: async (deviceId, installationId, caller) => {
      if (directory.fails) throw new Error('registry busy')
      return (
        installationId === installationOf(deviceId) && world.owners.get(deviceId) === caller.userId
      )
    },
  })
  // The router the running hub builds (`buildCapRouters`), mounted under the cap's key, so the
  // gate judges `personalDeviceSelf.callPass` and the caller is stamped as in production.
  const router = buildMountedCapRouterForTest('personal-device-self', () => ({
    ...method,
    ...buildCallReplies({ assertOwnInstallation: async () => undefined }, world.calls),
  }))

  /** The agent the hub builds from a bearer it verified. */
  async function agentOf(bearer: string): Promise<AuthenticatedAgent> {
    const principal = await world.verify(bearer)
    if (principal === null) throw new Error('the bearer authenticates nobody')
    return agentFromPrincipal(principal)
  }

  const ask = async (
    user: AuthenticatedAgent | null,
    deviceId: number,
    callId: string,
    installationId = installationOf(deviceId),
  ): Promise<PersonalDeviceCallPassResult> => {
    const call = router.createCaller({ user, deviceScopeLookup: world.lookup })['callPass']
    if (call === undefined) throw new Error('callPass is not mounted')
    return PersonalDeviceCallPassResultSchema.parse(
      await call({ deviceId, installationId, callId }),
    )
  }

  /** The sibling calls of the same capability, on the same router. */
  const replyBy = async (
    reply: 'answerCall' | 'declineCall',
    user: AuthenticatedAgent,
    deviceId: number,
    callId: string,
  ) => {
    const call = router.createCaller({ user, deviceScopeLookup: world.lookup })[reply]
    if (call === undefined) throw new Error(`${reply} is not mounted`)
    return call({ deviceId, installationId: installationOf(deviceId), callId })
  }
  const answerBy = (user: AuthenticatedAgent, deviceId: number, callId: string) =>
    replyBy('answerCall', user, deviceId, callId)
  const declineBy = (user: AuthenticatedAgent, deviceId: number, callId: string) =>
    replyBy('declineCall', user, deviceId, callId)

  const appOf = (userId: string) => agentOf(world.sessionOf(userId))

  /** The code the call was refused with, or `answered` when it was not. */
  const codeOf = async (asked: Promise<unknown>): Promise<string> => {
    try {
      await asked
      return 'answered'
    } catch (err: unknown) {
      if (!(err instanceof TRPCError)) throw err
      // As the hub answers it: a provider's refusal of the caller arrives as FORBIDDEN.
      const shape = {
        message: err.message,
        code: -32603 as const,
        data: { code: err.code, httpStatus: 500 },
      }
      return formatTrpcError({ error: err, shape, ctx: {} }).data.code
    }
  }

  return { ...world, directory, agentOf, ask, answerBy, declineBy, appOf, codeOf }
}

describe('the pass asked by the signed-in app', () => {
  it('is the pass of the route: the camera, a token of it, the public address', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const pass = await world.ask(await world.appOf('alice'), ALICE_PHONE, callId)
    expect(pass).toMatchObject({
      status: 'ok',
      deviceId: CAMERA,
      talk: true,
      hubBase: 'https://hub.example.com',
    })
    if (pass.status !== 'ok') throw new Error('no pass')
    expect((await world.verify(pass.token))?.username).toBe(`live-view:${CAMERA}`)
    expect(Object.keys(pass).toSorted()).toEqual(
      ['deviceId', 'expiresAt', 'hubBase', 'status', 'talk', 'token'].toSorted(),
    )
    world.state.base = null
    expect(await world.ask(await world.appOf('alice'), ALICE_PHONE, callId)).not.toHaveProperty(
      'hubBase',
    )
  })

  it('is judged by the gate as answerCall is, for a person granted a camera only', async () => {
    const world = await methodWorld()
    const bob = world.people.find((p) => p.id === 'bob')
    if (bob === undefined) throw new Error('no bob')
    bob.scopes = grantOf(CAMERA)
    const callId = await world.press()
    const app = await world.appOf('bob')
    const asked = await world.codeOf(world.ask(app, BOB_PHONE, callId))
    expect(asked).toBe(await world.codeOf(world.declineBy(app, BOB_PHONE, 'call-none')))
  })

  it("not this installation's device is one answer: another installation, or a phone not rung", async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    const unknown = { status: 'refused', reason: 'unknown' }
    expect(await world.ask(alice, ALICE_PHONE, callId, 'install-other')).toEqual(unknown)
    expect(await world.ask(alice, ALICE_TABLET, callId)).toEqual(unknown)
    expect(await world.ask(alice, ALICE_PHONE, 'call-none')).toEqual(unknown)
    expect(
      await world.codeOf(world.ask(alice, BOB_PHONE, callId)),
      "another person's device is refused before the provider",
    ).toBe('FORBIDDEN')
    expect(world.hub.grants.size).toBe(0)
    expect(world.minted).toEqual([])
  })

  it('an administrator gets no pass for a device that is not theirs', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    const admin: AuthenticatedAgent = { ...alice, id: 'carl', isAdmin: true, scopes: ['*'] }
    expect(await world.ask(admin, ALICE_PHONE, callId)).toEqual({
      status: 'refused',
      reason: 'unknown',
    })
    expect(world.minted).toEqual([])
  })

  it('names the camera refusals, and unavailable for what cannot be read or minted', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    const refused = (reason: string) => ({ status: 'refused', reason })
    world.state.camera = 'camera-gone'
    expect(await world.ask(alice, ALICE_PHONE, callId)).toEqual(refused('camera-gone'))
    world.state.camera = 'camera-disabled'
    expect(await world.ask(alice, ALICE_PHONE, callId)).toEqual(refused('camera-disabled'))
    world.state.camera = 'ok'
    for (const mint of ['throws', 'refuses'] as const) {
      world.state.mint = mint
      expect(await world.ask(alice, ALICE_PHONE, callId)).toEqual(refused('unavailable'))
    }
    world.state.mint = 'ok'
    world.directory.fails = true
    expect(await world.ask(alice, ALICE_PHONE, callId)).toEqual(refused('unavailable'))
    world.directory.fails = false
    const person = world.people.find((p) => p.id === 'alice')
    if (person === undefined) throw new Error('no alice')
    person.scopes = grantOf(ALICE_PHONE)
    const without = await world.appOf('alice')
    expect(await world.ask(without, ALICE_PHONE, callId)).toEqual(refused('no-access'))
  })

  it('asked twice, and by the route too: one grant for the call and the phone', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    const first = await world.ask(alice, ALICE_PHONE, callId)
    const second = await world.ask(alice, ALICE_PHONE, callId)
    const byRoute = await world.get(ALICE_PHONE, callId)
    expect([first.status, second.status, byRoute.status]).toEqual(['ok', 'ok', 200])
    expect(world.hub.grants.size).toBe(1)
    const tokens = [...world.minted]
    expect(tokens).toHaveLength(3)
    await world.calls.hangUp(ALICE_PHONE, callId)
    for (const token of tokens) expect(await world.verify(token)).toBeNull()
  })

  it('never answers the call: it keeps ringing, and no other phone is told to stop', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    await world.ask(await world.appOf('alice'), ALICE_PHONE, callId)
    await settle()
    expect(world.calls.standingOf(ALICE_PHONE, callId).kind).toBe('ringing')
    expect(world.pushes.filter((push) => push.operation === 'cancel')).toEqual([])
    expect((await world.get(BOB_PHONE, callId)).status).toBe(200)
  })

  it('writes the token in no log line', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    await world.ask(alice, ALICE_PHONE, callId)
    world.state.mint = 'answer-lost'
    await world.ask(alice, ALICE_PHONE, callId)
    expect(world.minted.length).toBeGreaterThan(0)
    expect(world.lines.some((line) => line.includes('call pass given'))).toBe(true)
    for (const token of world.minted) expect(world.lines.join('\n')).not.toContain(token)
  })
})

type MethodWorld = Awaited<ReturnType<typeof methodWorld>>

/** Alice's app answered the call on her phone and holds its pass. */
async function answeredByAlice(world: MethodWorld) {
  const callId = await world.press()
  const alice = await world.appOf('alice')
  expect(await world.answerBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
  const pass = await world.ask(alice, ALICE_PHONE, callId)
  if (pass.status !== 'ok') throw new Error('no pass')
  return { callId, alice, token: pass.token }
}

describe('declining on the phone that answered', () => {
  it('hangs up: the pass ends, and no new one is given', async () => {
    const world = await methodWorld()
    const { callId, alice, token } = await answeredByAlice(world)
    const media = await world.stream(token)
    expect(await world.declineBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
    expect(await world.verify(token)).toBeNull()
    expect(world.hub.grants.size).toBe(0)
    await settle()
    expect(media.end).toHaveBeenCalled()
    expect(await world.ask(alice, ALICE_PHONE, callId)).toEqual({
      status: 'refused',
      reason: 'unknown',
    })
  })

  it('hangs up a call answered through the route too', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    const alice = await world.appOf('alice')
    expect(await world.declineBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
    expect(await world.verify(token)).toBeNull()
  })

  it('said again is harmless', async () => {
    const world = await methodWorld()
    const { callId, alice } = await answeredByAlice(world)
    expect(await world.declineBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
    expect(await world.declineBy(alice, ALICE_PHONE, callId)).toEqual({ known: false })
    expect(world.hub.grants.size).toBe(0)
  })

  it('a phone that did not answer, rung or not, ends nothing', async () => {
    const world = await methodWorld()
    const { callId, token } = await answeredByAlice(world)
    for (const [who, phone] of [
      ['bob', BOB_PHONE],
      ['carl', CARL_PHONE],
      ['alice', ALICE_TABLET],
    ] as const) {
      expect(await world.declineBy(await world.appOf(who), phone, callId)).toEqual({
        known: false,
      })
    }
    expect(await world.verify(token)).not.toBeNull()
    expect(world.calls.standingOf(ALICE_PHONE, callId).kind).toBe('answered')
  })

  it.each([
    'liveUser',
    'minted',
  ] as const)('while the pass is being minted leaves no live pass (held at %s)', async (held) => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    await world.answerBy(alice, ALICE_PHONE, callId)
    let release = (): void => undefined
    world.gate[held] = new Promise<void>((resolve) => {
      release = resolve
    })
    const asked = world.ask(alice, ALICE_PHONE, callId)
    await settle()
    expect(await world.declineBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
    release()
    expect(await asked).toEqual({ status: 'refused', reason: 'unknown' })
    expect(world.hub.grants.size).toBe(0)
    for (const token of world.minted) expect(await world.verify(token)).toBeNull()
  })

  it('before anyone answered declines as before: the others keep ringing', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    expect(await world.declineBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
    expect(world.calls.standingOf(ALICE_PHONE, callId)).toEqual({
      kind: 'refused',
      reason: 'declined',
    })
    expect(world.calls.standingOf(BOB_PHONE, callId).kind).toBe('ringing')
    expect(await world.answerBy(alice, ALICE_PHONE, callId)).toEqual({ known: true })
  })
})

describe('a credential that is not a signed-in person', () => {
  it('reaches no pass: device credential, pass token, share link, API key, no session', async () => {
    const world = await methodWorld()
    const callId = await world.press()
    const alice = await world.appOf('alice')
    const pass = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const before = world.minted.length
    const link = await world.link.mint({
      cameraDeviceId: CAMERA,
      subjectUserId: 'alice',
      talk: false,
    })
    if (link.status !== 'ok') throw new Error('no token')
    const token: AuthenticatedAgent = {
      ...alice,
      username: 'token:script',
      isApiKey: true,
      interactive: false,
      userDelegated: false,
      scopes: [{ type: 'capability', target: 'personal-device-self', access: ['view', 'create'] }],
    }
    const callers: readonly (readonly [string, AuthenticatedAgent | null])[] = [
      ['device credential', await world.agentOf(await world.credentialOf(ALICE_PHONE))],
      ['pass token', await world.agentOf(pass)],
      ['live view', await world.agentOf(link.token)],
      [
        'share link',
        {
          ...token,
          scopes: [{ type: 'share-view', grant: { kind: 'grid-view', deviceIds: [CAMERA] } }],
        },
      ],
      ['API key', token],
      ["an administrator's API key", { ...token, isAdmin: true, scopes: ['*'] }],
      ['no session, as an addon calls', null],
    ]
    for (const [who, user] of callers) {
      const code = await world.codeOf(world.ask(user, ALICE_PHONE, callId))
      expect(['FORBIDDEN', 'UNAUTHORIZED'], `${who}: ${code}`).toContain(code)
    }
    // Nothing was minted past the pass of the route above.
    expect(world.minted).toHaveLength(before)
  })
})
