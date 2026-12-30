/**
 * The pass of one doorbell call (D1336), over the real route, call service, mint, verifier and
 * review.
 *
 * Disarm: drop the `holds` check in the verifier -> "the losing phone" and "hub restart" fail;
 * the one in `principal-now` -> "the review ends it"; no `passGiven` after the mint -> the two
 * race cases; `end()` keeping every grant -> "rings out"; no tombstone -> "before the mint
 * registers"; a distinct reason on the wire -> "one answer".
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { callerHeadersOf } from '../../api/data-plane/caller-headers.js'
import {
  authorizeProcedureFor,
  liveMediaAccessOf,
  TALK_PROBE,
} from '../../api/trpc/device-access.js'
import { agentFromPrincipal } from '../../api/trpc/trpc.context.js'
import {
  ALICE_PHONE,
  ALICE_TABLET,
  BOB_PHONE,
  CAMERA,
  CARL_PHONE,
  DOORBELL,
  LiveViewGrants,
  callPassWorld,
  settle,
} from './call-pass-world.js'

const MIN = 60_000

afterEach(() => vi.useRealTimers())

describe('the pass of a ringing call', () => {
  it('gives a rung phone the pass twice, and takes no live place until a stream opens', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const first = await world.get(ALICE_PHONE, callId)
    const second = await world.get(ALICE_PHONE, callId)
    expect(first.status).toBe(200)
    expect(first.headers['cache-control']).toBe('no-store')
    expect(Object.keys(first.body).toSorted()).toEqual(
      ['deviceId', 'expiresAt', 'hubBase', 'talk', 'token'].toSorted(),
    )
    expect(first.body).toMatchObject({
      deviceId: CAMERA,
      talk: true,
      hubBase: 'https://hub.example.com',
    })
    const principal = await world.verify(world.tokenOf(first))
    expect(principal?.username).toBe(`live-view:${CAMERA}`)
    expect(await world.verify(world.tokenOf(second))).not.toBeNull()
    expect(world.connections.size).toBe(0)
    expect(world.hub.grants.size).toBe(1)
  })

  it('every refusal of the call is one answer', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const answers = [
      await world.get(ALICE_TABLET, callId), // the same person, a phone that was not rung
      await world.get(CARL_PHONE, callId), // another person
      await world.get(ALICE_PHONE, 'call-unknown'),
      await world.get(ALICE_PHONE, 'a/b'),
    ]
    world.owners.set(BOB_PHONE, 'carl')
    const bob = await world.deviceCredentials.mintDeviceToken(
      world.stamped({ deviceId: BOB_PHONE, ownerUserId: 'bob' }),
    )
    if (bob.status !== 'ok') throw new Error('no credential')
    answers.push(await world.ask(bob.token, callId)) // the phone is not the caller's now
    await world.calls.decline(ALICE_PHONE, callId)
    answers.push(await world.get(ALICE_PHONE, callId)) // declined
    answers.push(await world.answerByPost(ALICE_PHONE, callId)) // and it cannot answer this way
    await world.advance(MIN)
    answers.push(await world.get(BOB_PHONE, callId)) // over
    for (const answer of answers) {
      expect(answer.status).toBe(404)
      expect(answer.body).toEqual({ reason: 'unknown' })
      // Every header but the clock of the answer.
      expect({ ...answer.headers, date: null }).toEqual({ ...answers[0]?.headers, date: null })
    }
  })

  it('refuses a credential that is bound to no device, and the preconditions only after the call', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const link = await world.link.mint({
      cameraDeviceId: CAMERA,
      subjectUserId: 'alice',
      talk: false,
    })
    if (link.status !== 'ok') throw new Error('no token')
    expect((await world.ask(link.token, callId)).status).not.toBe(200)
    world.state.camera = 'camera-disabled'
    expect(await world.get(ALICE_PHONE, callId)).toMatchObject({
      status: 409,
      body: { reason: 'camera-disabled' },
    })
    expect((await world.get(ALICE_TABLET, callId)).body).toEqual({ reason: 'unknown' })
    world.state.camera = 'ok'
    world.state.ownerFails = true
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(503)
    const bad = await world.ask(await world.credentialOf(ALICE_PHONE), callId, 'POST', {})
    expect(bad.status).toBe(503)
  })
})

describe('a hub without a public endpoint', () => {
  it('gives the pass without hubBase, also when the endpoint cannot be read', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const usual = await world.get(ALICE_PHONE, callId)
    expect(usual).toMatchObject({ status: 200, body: { hubBase: 'https://hub.example.com' } })
    world.state.base = null
    const none = await world.get(ALICE_PHONE, callId)
    expect(none.status).toBe(200)
    expect(none.body).toHaveProperty('token')
    expect(none.body).not.toHaveProperty('hubBase')
    world.state.baseFails = true
    const unread = await world.get(ALICE_PHONE, callId)
    expect(unread.status).toBe(200)
    expect(unread.body).toHaveProperty('token')
    expect(unread.body).not.toHaveProperty('hubBase')
  })
})

describe('who is not a rung phone', () => {
  it('a POST that does not say answered is refused, and the call still rings', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const credential = await world.credentialOf(ALICE_PHONE)
    for (const body of [{}, { answered: false }, { answered: 'true' }]) {
      expect(await world.ask(credential, callId, 'POST', body)).toMatchObject({
        status: 400,
        body: { reason: 'bad-request' },
      })
    }
    expect(world.pushes.filter((push) => push.operation === 'cancel')).toEqual([])
    expect((await world.get(BOB_PHONE, callId)).status).toBe(200)
  })

  it('a login session and a share link reach no pass', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    expect(await world.ask(world.sessionOf('alice'), callId)).toMatchObject({
      status: 403,
      body: { reason: 'scope' },
    })
    const link = await world.link.mint({
      cameraDeviceId: CAMERA,
      subjectUserId: 'alice',
      talk: false,
    })
    if (link.status !== 'ok') throw new Error('no token')
    const principal = await world.verify(link.token)
    if (principal === null) throw new Error('no principal')
    const headers = callerHeadersOf(null, principal, undefined)
    expect(
      await world.reach(
        Object.fromEntries(
          Object.entries(headers).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        ),
        callId,
      ),
    ).toMatchObject({ status: 403, body: { reason: 'scope' } })
    expect(world.hub.grants.size).toBe(0)
  })

  it('a phone that may not view the camera does not answer the call for the others', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const bob = world.people.find((p) => p.id === 'bob')
    if (bob === undefined) throw new Error('no bob')
    bob.scopes = []
    expect(await world.answerByPost(BOB_PHONE, callId)).toMatchObject({
      status: 403,
      body: { reason: 'no-access' },
    })
    await settle()
    expect(world.pushes.filter((push) => push.operation === 'cancel')).toEqual([])
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(200)
  })
})

describe('a mint that gives no token', () => {
  it.each([
    'throws',
    'refuses',
  ] as const)('on a refresh (%s): the earlier pass and its stream stay', async (how) => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const stream = await world.stream(token)
    world.state.mint = how
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(503)
    await settle()
    expect(stream.end).not.toHaveBeenCalled()
    expect(await world.verify(token)).not.toBeNull()
    // A call that is over still ends it.
    await world.advance(MIN)
    expect(await world.verify(token)).toBeNull()
  })

  it('on the first ask, the hub’s answer lost: no grant is left', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    world.state.mint = 'answer-lost'
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(503)
    expect(world.hub.grants.size).toBe(0)
    world.state.mint = 'ok'
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(200)
  })
})

describe('the cancels of an answer by POST', () => {
  it('are not waited for, and are still sent', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    let open: () => void = () => {}
    world.gate.cancelPush = new Promise<void>((resolve) => {
      open = resolve
    })
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    expect(world.pushes.filter((push) => push.operation === 'cancel')).toEqual([])
    open()
    await settle()
    expect(world.pushes.filter((push) => push.operation === 'cancel')).toEqual([
      { phone: BOB_PHONE, operation: 'cancel' },
    ])
  })

  it('a cancel that fails is logged', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    world.state.cancelFails = true
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    await settle()
    expect(world.lines.join('\n')).toContain('socket hang up')
  })
})

describe('talk on a pass', () => {
  const TALK = ['intercom.startSession', 'intercom.handleAnswer', 'intercom.stopSession']

  it('opens no talk method of the API, and still talks on the media plane', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const principal = await world.verify(token)
    if (principal === null) throw new Error('no principal')
    const agent = agentFromPrincipal(principal)
    for (const path of TALK) {
      expect(authorizeProcedureFor(agent, path, { deviceId: CAMERA }, world.lookup).ok).toBe(false)
    }
    expect(liveMediaAccessOf(principal, CAMERA, world.lookup, TALK_PROBE)).toBe(true)
    // What the media connection is stamped with when it opens.
    const admission = await world.connections.admit(principal)
    expect(admission.ok && admission.reach.talk.has(CAMERA)).toBe(true)
  })

  it('a token without a ref opens them as before', async () => {
    const world = await callPassWorld()
    const link = await world.link.mint({
      cameraDeviceId: CAMERA,
      subjectUserId: 'alice',
      talk: true,
    })
    if (link.status !== 'ok') throw new Error('no token')
    const principal = await world.verify(link.token)
    if (principal === null) throw new Error('no principal')
    const agent = agentFromPrincipal(principal)
    for (const path of TALK) {
      expect(authorizeProcedureFor(agent, path, { deviceId: CAMERA }, world.lookup).ok).toBe(true)
    }
  })
})

describe('the grant ends with the call', () => {
  it.each([
    [
      'answerCall',
      async (w: Awaited<ReturnType<typeof callPassWorld>>, id: string) => {
        await w.calls.answer(BOB_PHONE, id)
      },
    ],
    [
      'POST answered',
      async (w: Awaited<ReturnType<typeof callPassWorld>>, id: string) => {
        w.tokenOf(await w.answerByPost(BOB_PHONE, id))
      },
    ],
  ])('the losing phone is refused and its stream ends at once (%s)', async (_name, answer) => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const stream = await world.stream(token)
    await answer(world, callId)
    await settle()
    expect(stream.end).toHaveBeenCalledWith('credential-expired')
    expect(await world.verify(token)).toBeNull()
    expect((await world.get(ALICE_PHONE, callId)).body).toEqual({ reason: 'unknown' })
    expect((await world.answerByPost(ALICE_PHONE, callId)).status).toBe(404)
  })

  it('the review ends it even where nothing told the connection', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const principal = await world.verify(token)
    if (principal === null) throw new Error('no principal')
    const admission = await world.connections.admit(principal)
    if (!admission.ok) throw new Error(admission.reason)
    const end = vi.fn(async () => true)
    world.hub.grants = new LiveViewGrants()
    world.connections.follow({
      admission,
      addonId: 'stream-broker',
      socket: { destroy: () => {}, once: () => {} },
      end,
    })
    await world.connections.review()
    expect(end).toHaveBeenCalledWith('credential-expired')
  })

  it('a decline ends the decliner’s own grant and no other', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const alice = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const bob = world.tokenOf(await world.get(BOB_PHONE, callId))
    await world.calls.decline(ALICE_PHONE, callId)
    expect(await world.verify(alice)).toBeNull()
    expect(await world.verify(bob)).not.toBeNull()
  })

  it.each([
    [
      'hang-up',
      async (w: Awaited<ReturnType<typeof callPassWorld>>, id: string) => {
        expect((await w.hangUp(ALICE_PHONE, id)).status).toBe(200)
        expect((await w.hangUp(ALICE_PHONE, id)).status).toBe(200)
      },
    ],
    [
      'the ring rings out',
      async (w: Awaited<ReturnType<typeof callPassWorld>>) => {
        await w.advance(MIN)
      },
    ],
    [
      'the addon stops',
      async (w: Awaited<ReturnType<typeof callPassWorld>>) => {
        await w.calls.dispose()
      },
    ],
  ])('%s: the pass is refused and its stream ends', async (_name, over) => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const stream = await world.stream(token)
    await over(world, callId)
    await settle()
    expect(stream.end).toHaveBeenCalled()
    expect(await world.verify(token)).toBeNull()
  })
})

describe('an answered call', () => {
  it.each(['answerCall first', 'POST first'])('both orders work (%s)', async (order) => {
    const world = await callPassWorld()
    const callId = await world.press()
    if (order === 'answerCall first') {
      expect((await world.calls.answer(ALICE_PHONE, callId)).known).toBe(true)
      world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    } else {
      world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
      expect((await world.calls.answer(ALICE_PHONE, callId)).known).toBe(true)
    }
    expect((await world.calls.answer(BOB_PHONE, callId)).known).toBe(false)
    expect((await world.get(BOB_PHONE, callId)).status).toBe(404)
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(200)
  })

  it('a repeated POST after a cold start answers again and pushes nothing a second time', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    const sent = [...world.pushes]
    expect(sent.filter((push) => push.operation === 'cancel')).toEqual([
      { phone: BOB_PHONE, operation: 'cancel' },
    ])
    world.tokenOf(await world.get(ALICE_PHONE, callId))
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    expect(world.pushes).toEqual(sent)
  })

  it('lives past ten minutes while the phone keeps asking, never past the hour', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    for (let i = 1; i <= 6; i += 1) {
      await world.advance(9 * MIN)
      expect((await world.get(ALICE_PHONE, callId)).status).toBe(200)
    }
    const stream = await world.stream(world.tokenOf(await world.get(ALICE_PHONE, callId)))
    await world.advance(6 * MIN)
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(404)
    expect(stream.end).toHaveBeenCalled()
    expect(world.hub.grants.size).toBe(0)
  })

  it('ends ten minutes after the last pass', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    await world.advance(10 * MIN)
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(404)
  })

  it('ends on the hang-up of the phone that answered, not of another', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    await world.hangUp(BOB_PHONE, callId)
    expect(await world.verify(token)).not.toBeNull()
    await world.hangUp(ALICE_PHONE, callId)
    expect(await world.verify(token)).toBeNull()
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(404)
  })

  it('does not hold back the next press', async () => {
    const world = await callPassWorld()
    const first = await world.press()
    const token = world.tokenOf(await world.answerByPost(ALICE_PHONE, first))
    const second = await world.press()
    expect(second).not.toBe(first)
    expect((await world.get(BOB_PHONE, second)).status).toBe(200)
    expect(await world.verify(token)).not.toBeNull()
  })
})

describe('what ends a pass from outside the call', () => {
  it('a person who loses the camera: refused, and the running stream ends on the review', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const stream = await world.stream(world.tokenOf(await world.get(ALICE_PHONE, callId)))
    const alice = world.people.find((p) => p.id === 'alice')
    if (alice === undefined) throw new Error('no alice')
    alice.scopes = []
    expect((await world.get(ALICE_PHONE, callId)).status).not.toBe(200)
    await world.connections.review()
    expect(stream.end).toHaveBeenCalled()
  })

  it('a withdrawn credential: refused, and the running stream ends at once', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    const stream = await world.stream(token)
    await world.deviceCredentials.revokeDeviceTokens(world.stamped({ deviceId: ALICE_PHONE }))
    await settle()
    expect(stream.end).toHaveBeenCalled()
    expect(await world.verify(token)).toBeNull()
    expect((await world.get(ALICE_PHONE, callId)).status).toBe(401)
  })

  it('a hub restart: every pass is refused', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const token = world.tokenOf(await world.get(ALICE_PHONE, callId))
    world.hub.grants = new LiveViewGrants()
    expect(await world.verify(token)).toBeNull()
  })
})

describe('a mint in flight', () => {
  function held(): { readonly wait: Promise<void>; readonly open: () => void } {
    let open: () => void = () => {}
    const wait = new Promise<void>((resolve) => {
      open = resolve
    })
    return { wait, open }
  }

  it('another phone answers before the mint registers: no live grant is left', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    await world.credentialOf(ALICE_PHONE)
    const gate = held()
    world.gate.liveUser = gate.wait
    const asked = world.get(ALICE_PHONE, callId)
    for (let i = 0; i < 5; i += 1) await settle()
    await world.calls.answer(BOB_PHONE, callId)
    gate.open()
    expect(await asked).toMatchObject({ status: 404, body: { reason: 'unknown' } })
    expect(world.hub.grants.size).toBe(0)
    for (const token of world.minted) expect(await world.verify(token)).toBeNull()
  })

  it('the call ends between the mint and its answer: no live grant is left', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    const gate = held()
    world.gate.minted = gate.wait
    const asked = world.get(ALICE_PHONE, callId)
    for (let i = 0; i < 20; i += 1) await settle()
    expect(world.hub.grants.size).toBe(1)
    await world.calls.answer(BOB_PHONE, callId)
    gate.open()
    expect((await asked).status).toBe(404)
    expect(world.hub.grants.size).toBe(0)
  })
})

describe('a test call', () => {
  it('has the same rules', async () => {
    const world = await callPassWorld()
    const started = await world.calls.startTestCall({
      phoneDeviceId: ALICE_PHONE,
      cameraId: CAMERA,
      logDeviceId: CAMERA,
      ringMs: MIN,
      delayMs: 0,
    })
    if (started.status !== 'sent') throw new Error(started.status)
    const token = world.tokenOf(await world.get(ALICE_PHONE, started.callId))
    expect((await world.get(BOB_PHONE, started.callId)).status).toBe(404)
    await world.calls.onPressed(DOORBELL) // the real press takes the camera
    expect(await world.verify(token)).toBeNull()
    expect((await world.get(ALICE_PHONE, started.callId)).status).toBe(404)
  })

  it('a simulated end ends the grant', async () => {
    const world = await callPassWorld()
    const started = await world.calls.startTestCall({
      phoneDeviceId: ALICE_PHONE,
      cameraId: CAMERA,
      logDeviceId: CAMERA,
      ringMs: MIN,
      delayMs: 0,
      end: { kind: 'withdrawn', afterMs: 1000 },
    })
    if (started.status !== 'sent') throw new Error(started.status)
    const token = world.tokenOf(await world.get(ALICE_PHONE, started.callId))
    await world.advance(1000)
    expect(await world.verify(token)).toBeNull()
  })
})

describe('the mint', () => {
  it('a token without a ref is what it was: no list is asked', async () => {
    const world = await callPassWorld()
    const link = await world.link.mint({
      cameraDeviceId: CAMERA,
      subjectUserId: 'alice',
      talk: false,
    })
    if (link.status !== 'ok') throw new Error('no token')
    world.hub.grants = new LiveViewGrants()
    const principal = await world.verify(link.token)
    expect(principal?.username).toBe(`live-view:${CAMERA}`)
    expect(principal).not.toHaveProperty('liveViewGrantRef')
    expect(world.hub.grants.size).toBe(0)
  })

  it('only the personal devices addon may mint with a ref or end grants', async () => {
    const world = await callPassWorld()
    const withRef = { cameraDeviceId: CAMERA, subjectUserId: 'alice', talk: false, grantRef: 'r' }
    await expect(world.link.mint(withRef)).rejects.toThrow(/not allowed/)
    const stampedByAnother = { ...withRef, callerAddonId: 'other' }
    await expect(world.link.mint(stampedByAnother)).rejects.toThrow(/not allowed/)
    await expect(world.link.endGrants({ all: true })).rejects.toThrow(/not allowed/)
    expect(world.hub.grants.size).toBe(0)
  })

  it('no log line holds a token', async () => {
    const world = await callPassWorld()
    const callId = await world.press()
    world.tokenOf(await world.get(ALICE_PHONE, callId))
    world.tokenOf(await world.answerByPost(ALICE_PHONE, callId))
    await world.hangUp(ALICE_PHONE, callId)
    for (const token of world.minted) await world.verify(token)
    const credential = await world.credentialOf(ALICE_PHONE)
    const all = world.lines.join('\n')
    expect(all).toContain('call pass given')
    for (const secret of [...world.minted, credential]) {
      expect(all).not.toContain(secret)
      expect(all).not.toContain(secret.split('.')[2] ?? secret)
    }
  })
})
