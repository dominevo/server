/**
 * The pass of a doorbell call with its real parts, end to end: the device credential (real token
 * service and mint), the data-plane gate and the caller headers the hub writes, the personal
 * devices' route and call service, the live-view mint, the signer, the verifier and the review of
 * open connections. Only what is outside the hub (the relay, the device registry, the directory)
 * is stood in for.
 */
import { createServer } from 'node:http'
import {
  staticJwtSigningKey,
  stampCallerAddonId,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import {
  DEVICE_CREDENTIAL_ADDON_ID,
  makeInMemoryRecords,
  type IScopedLogger,
  type LiveViewMintInput,
  type UserScope,
} from '@dominevo/types'
import { onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { createCallLiveHandler } from '../../../../../packages/system/src/builtins/personal-devices/call/call-live-plane.js'
import type { CallPassIssuePorts } from '../../../../../packages/system/src/builtins/personal-devices/call/call-pass-issue.js'
import { DoorbellCallService } from '../../../../../packages/system/src/builtins/personal-devices/call/doorbell-call-service.js'
import { DOORBELL_CALL_ENGLISH } from '../../../../../packages/system/src/builtins/personal-devices/call/doorbell-call-texts.js'
import { callerHeadersOf } from '../../api/data-plane/caller-headers.js'
import { AuthService } from '../../core/auth/auth.service.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'
import { authorizeAddonBearer } from '../addon-route-auth.js'
import { createCredentialVerifier } from '../credential-verifier.js'
import { createDeviceCredentialProvider } from '../device-credential.js'
import { LiveViewGrants } from '../live-view-grants.js'
import { createLiveViewLinkProvider } from '../live-view-link.js'
import { OpenMediaConnections } from '../open-media-connections.js'
import { createPrincipalNow } from '../principal-now.js'
import { SessionConnections } from '../session-connections.js'

const AnswerBodySchema = z.record(z.string(), z.unknown())

export const DOORBELL = 700
export const CAMERA = 615
export const OTHER_CAMERA = 616
export const ALICE_PHONE = 31
export const ALICE_TABLET = 32
export const BOB_PHONE = 41
export const CARL_PHONE = 51

const SEES_CAMERA: readonly UserScope[] = [
  { type: 'device', selector: { kind: 'ids', ids: [CAMERA] }, access: ['view', 'create'] },
]

interface Person {
  readonly id: string
  isAdmin: boolean
  scopes: readonly UserScope[]
}

interface Timer {
  readonly at: number
  readonly run: () => Promise<void>
  cancelled: boolean
}

export interface Answer {
  readonly status: number
  readonly body: Record<string, unknown>
  readonly headers: Record<string, string | number>
}

const PHONES = [
  { deviceId: ALICE_PHONE, userId: 'alice', name: 'Alice phone' },
  { deviceId: ALICE_TABLET, userId: 'alice', name: 'Alice tablet' },
  { deviceId: BOB_PHONE, userId: 'bob', name: 'Bob phone' },
  { deviceId: CARL_PHONE, userId: 'carl', name: 'Carl phone' },
]

/** Alice's phone and Bob's phone are rung; Alice's tablet and Carl's phone are not. */
export async function callPassWorld() {
  // One clock for the signer, the verifier, the grants and the call: only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  const clock = { now: Date.now() }
  const lines: string[] = []
  const record = (message: string, ctx?: unknown): void => {
    lines.push(JSON.stringify([message, ctx ?? null]))
  }
  const logger: IScopedLogger = {
    debug: record,
    info: record,
    warn: record,
    error: record,
    child: () => logger,
    withTags: () => logger,
  }
  const people: Person[] = ['alice', 'bob', 'carl'].map((id) => ({
    id,
    isAdmin: false,
    scopes: SEES_CAMERA,
  }))
  const directory = () => ({
    listUsers: async () =>
      people.map((p) => ({ id: p.id, username: p.id, isAdmin: p.isAdmin, scopes: [...p.scopes] })),
  })
  const owners = new Map(PHONES.map((p) => [p.deviceId, p.userId]))
  const lookup: DeviceScopeLookup = {
    getAncestors: () => [],
    getType: () => 'camera',
    getLocation: () => null,
    getOwner: (id) => owners.get(id) ?? null,
  }

  const auth = new AuthService(
    // Type boundary: `AuthService` takes the `ConfigService` class and reads nothing from it here.
    { get: () => undefined, update: () => undefined } as never,
    undefined,
    staticJwtSigningKey('call-pass-spec-secret'),
  )
  const records = makeInMemoryRecords('core-auth')
  await records.records.declare(coreAuthRecordKinds)
  const kind = records.records.kind(coreAuthRecordKinds['credential-tokens'])
  const tokens = new CredentialTokenService(auth)
  tokens.bindKind(() => kind)

  // As `main.ts` wires it: one list, told of withdrawn device credentials.
  const hub = { grants: new LiveViewGrants({ now: () => clock.now }) }
  tokens.onDeviceTokenRevoked((deviceId) => hub.grants.endHeldBy(deviceId))
  // Where a spec holds a mint: before the hub registers the grant, or before its answer arrives.
  const gate: { liveUser: Promise<void>; minted: Promise<void>; cancelPush: Promise<void> } = {
    liveUser: Promise.resolve(),
    minted: Promise.resolve(),
    cancelPush: Promise.resolve(),
  }
  const link = createLiveViewLinkProvider({
    signer: auth,
    liveUser: async (id) => {
      await gate.liveUser
      return people.some((p) => p.id === id)
    },
    cameraHasTwoWayAudio: async () => true,
    subjectMayTalk: async () => true,
    grants: {
      allow: (...args) => hub.grants.allow(...args),
      end: (refs) => hub.grants.end(refs),
      endAll: () => hub.grants.endAll(),
    },
    now: () => clock.now,
    logger,
  })
  const deviceCredentials = createDeviceCredentialProvider({
    tokens,
    owner: async (id) => {
      const person = people.find((p) => p.id === id)
      return person === undefined ? null : { isAdmin: person.isAdmin, scopes: [...person.scopes] }
    },
  })
  const verifier = createCredentialVerifier({
    verifyJwt: (token) => auth.verifyToken(token),
    verifyCredentialJwt: (token) => auth.verifyCredentialToken(token),
    verifyLiveViewJwt: (token) => auth.verifyLiveViewToken(token),
    liveViewGrants: { holds: (ref) => hub.grants.holds(ref) },
    users: directory,
    internal: () => null,
    tokenRows: () => tokens,
    deviceScopeLookup: lookup,
    usage: { record: () => {} },
  })

  const connections = new OpenMediaConnections({
    principalsNow: createPrincipalNow({
      users: directory,
      tokenRows: () => tokens,
      sessionRefusal: () => null,
      lookup,
      liveViewGrants: { holds: (ref) => hub.grants.holds(ref) },
      now: () => clock.now,
    }),
    fleet: () => [{ id: CAMERA }, { id: OTHER_CAMERA }],
    lookup,
    sessions: new SessionConnections(),
    liveViewGrants: { hold: (...args) => hub.grants.hold(...args) },
    logger,
  })

  const timers: Timer[] = []
  const pushes: { phone: number; operation: string }[] = []
  const list = {
    entries: [
      { recipient: `device:${ALICE_PHONE}`, mode: 'call' as const },
      { recipient: `device:${BOB_PHONE}`, mode: 'call' as const },
    ],
  }
  let callSeq = 0
  let grantSeq = 0
  const stamped = <T extends object>(input: T): T =>
    // The transport's stamp, as the kernel writes it on every addon call.
    stampCallerAddonId(input, DEVICE_CREDENTIAL_ADDON_ID) as T
  const calls = new DoorbellCallService({
    logger,
    setting: () => ({ kind: 'set', setting: { cameraId: CAMERA, entries: [...list.entries] } }),
    phones: () => PHONES,
    mayRing: () => true,
    hubId: async () => 'hub-1',
    cameraName: async () => 'Front door',
    liveUrl: async () => null,
    texts: async () => DOORBELL_CALL_ENGLISH,
    sendCall: async (phone, ring) => {
      if (ring.operation === 'cancel') {
        await gate.cancelPush
        if (state.cancelFails) throw new Error('socket hang up')
      }
      pushes.push({ phone, operation: ring.operation })
      return { status: 'sent' }
    },
    callRefusal: async () => null,
    notify: async () => ({ status: 'sent', trimmed: false }),
    schedule: (ms, run) => {
      const timer: Timer = { at: clock.now + ms, run, cancelled: false }
      timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
    now: () => clock.now,
    newCallId: () => `call-${++callSeq}`,
    newGrantRef: () => `grant-${++grantSeq}`,
    endGrants: async (refs) => {
      await link.endGrants(stamped({ refs: [...refs] }))
    },
  })

  const state = {
    camera: 'ok' as 'ok' | 'camera-gone' | 'camera-disabled',
    base: 'https://hub.example.com' as string | null,
    ownerFails: false,
    baseFails: false,
    cancelFails: false,
    mint: 'ok' as 'ok' | 'throws' | 'refuses' | 'answer-lost',
  }
  const minted: string[] = []
  /** What the route and the method read alike, past the question of whose phone asks. */
  const passPorts: CallPassIssuePorts = {
    camera: async () => state.camera,
    canView: async (userId, _isAdmin, cameraId) => {
      const scopes = people.find((p) => p.id === userId)?.scopes ?? []
      // The camera grant of the older rows, or an item of a person's grants row.
      return (
        scopes === SEES_CAMERA ||
        scopes.some(
          (scope) =>
            scope.type === 'grants' &&
            scope.items.some((item) => item.kind === 'device' && item.deviceId === cameraId),
        )
      )
    },
    publicBase: async () => {
      if (state.baseFails) throw new Error('no network list yet')
      return state.base
    },
    mint: async (input: LiveViewMintInput) => {
      if (state.mint === 'throws') throw new Error('the hub did not answer')
      if (state.mint === 'refuses') return { status: 'refused', reason: 'mint-failed' }
      if (state.mint === 'answer-lost') {
        await link.mint(stamped(input))
        throw new Error('the answer was lost')
      }
      const result = await link.mint(stamped(input))
      if (result.status === 'ok') minted.push(result.token)
      await gate.minted
      return result
    },
  }
  const handler = createCallLiveHandler({
    logger,
    calls,
    ports: {
      ownerOf: async (deviceId) => {
        if (state.ownerFails) throw new Error('registry busy')
        return owners.get(deviceId) ?? null
      },
      ...passPorts,
    },
  })
  const plane = createServer((req, res) => void handler(req, res))
  await new Promise<void>((ready) => plane.listen(0, '127.0.0.1', ready))
  onTestFinished(() => {
    plane.close()
  })
  const address = plane.address()
  if (address === null || typeof address === 'string') throw new Error('the plane has no port')
  const origin = `http://127.0.0.1:${address.port}`

  const credentials = new Map<number, string>()
  async function credentialOf(deviceId: number): Promise<string> {
    const known = credentials.get(deviceId)
    if (known !== undefined) return known
    const result = await deviceCredentials.mintDeviceToken(
      stamped({ deviceId, ownerUserId: owners.get(deviceId) ?? '' }),
    )
    if (result.status !== 'ok') throw new Error(`no credential: ${result.status}`)
    credentials.set(deviceId, result.token)
    return result.token
  }

  /** One request as the hub carries it: the gate, the caller headers, then the plane. */
  async function ask(
    bearer: string,
    callId: string,
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<Answer> {
    const gated = await authorizeAddonBearer({
      bearer,
      verifier,
      target: {
        addonId: 'personal-devices',
        method,
        access: 'viewer',
        share: [],
        deviceExtension: true,
      },
      logger,
    })
    if (!gated.ok) return { status: gated.status, body: { gate: gated.error }, headers: {} }
    const answered = await fetch(`${origin}/${callId}`, {
      method,
      headers: {
        ...Object.fromEntries(
          Object.entries(callerHeadersOf(null, gated.principal, undefined)).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        ),
        connection: 'close',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return {
      status: answered.status,
      body: AnswerBodySchema.parse(await answered.json()),
      headers: Object.fromEntries(answered.headers),
    }
  }

  const get = async (phone: number, callId: string) => ask(await credentialOf(phone), callId)
  const answerByPost = async (phone: number, callId: string) =>
    ask(await credentialOf(phone), callId, 'POST', { answered: true })
  const hangUp = async (phone: number, callId: string) =>
    ask(await credentialOf(phone), callId, 'DELETE')

  /** A request handed straight to the plane, past the gate, with the headers given. */
  async function reach(headers: Record<string, string>, callId: string): Promise<Answer> {
    const answered = await fetch(`${origin}/${callId}`, {
      headers: { ...headers, connection: 'close' },
    })
    return {
      status: answered.status,
      body: AnswerBodySchema.parse(await answered.json()),
      headers: Object.fromEntries(answered.headers),
    }
  }

  /** A person's login session, as a browser holds it. */
  const sessionOf = (userId: string): string =>
    auth.signToken({
      userId,
      username: userId,
      isAdmin: false,
      allowedProviders: '*',
      allowedDevices: {},
    })

  /** The token of a pass, failing the spec when there is none. */
  function tokenOf(answer: Answer): string {
    const { token } = answer.body
    if (answer.status !== 200 || typeof token !== 'string') {
      throw new Error(`no pass: ${answer.status} ${JSON.stringify(answer.body)}`)
    }
    return token
  }

  /** A media connection opened with a pass, as the plane holds it. */
  async function stream(token: string) {
    const principal = await verifier.verify(token, {})
    if (principal === null) throw new Error('the pass authenticates nobody')
    const admission = await connections.admit(principal)
    if (!admission.ok) throw new Error(admission.reason)
    const end = vi.fn(async () => true)
    const drop = connections.follow({
      admission,
      addonId: 'stream-broker',
      socket: { destroy: () => {}, once: () => {} },
      end,
    })
    if (drop === null) throw new Error('no place')
    return { end, drop }
  }

  const press = async (): Promise<string> => {
    await calls.onPressed(DOORBELL)
    return `call-${callSeq}`
  }

  async function advance(ms: number): Promise<void> {
    clock.now += ms
    vi.setSystemTime(clock.now)
    for (const timer of [...timers]) {
      if (!timer.cancelled && timer.at <= clock.now) {
        timer.cancelled = true
        await timer.run()
      }
    }
    await settle()
  }

  return {
    hub,
    clock,
    gate,
    state,
    owners,
    people,
    list,
    lines,
    logger,
    minted,
    pushes,
    link,
    calls,
    passPorts,
    tokens,
    connections,
    verifier,
    deviceCredentials,
    stamped,
    credentialOf,
    ask,
    reach,
    sessionOf,
    lookup,
    get,
    answerByPost,
    hangUp,
    tokenOf,
    stream,
    press,
    advance,
    verify: (bearer: string) => verifier.verify(bearer, {}),
  }
}

export const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export { LiveViewGrants }
