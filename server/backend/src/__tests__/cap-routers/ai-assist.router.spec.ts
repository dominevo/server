/**
 * `ai-assist` router (planning#1520): who reaches what, and what the provider is handed.
 *
 * Two layers are asserted, each where it lives: the D1132 feature gate through the ONE matcher
 * (`checkScopeAccess`, which `protectedProcedure` asks), and the caller the router injects through
 * the built router.
 */
import {
  AI_ASSIST_FEATURE,
  FEATURE_CATALOG,
  type CapCaller,
  type GrantItem,
  type IAiAssistProvider,
  type UserScope,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkScopeAccess, type DeviceScopeLookup } from '@dominevo/server/system'
import { DEVICE_EXTENSION_GRANTS } from '../../auth/device-credential.js'
import { installPolicy, removePolicy } from '../feature-policy-fixture.js'
import { buildCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

const lookup: DeviceScopeLookup = {
  getAncestors: () => [],
  getType: () => null,
  getLocation: () => null,
}

function grants(...items: GrantItem[]): readonly UserScope[] {
  return [{ type: 'grants', items }]
}
const ALL: GrantItem = { kind: 'all-devices' }
const REVOKED: GrantItem = { kind: 'feature', featureId: AI_ASSIST_FEATURE, effect: 'revoke' }

const REQUEST_ID = '0b0e1c7e-5d1c-4b5e-9a57-3c1f6f2a9d10'
const GENERATE = {
  requestId: REQUEST_ID,
  acceptedReach: 'hub-local',
  prompt: 'hello',
  languages: ['en'],
}
const TRANSLATE = {
  requestId: REQUEST_ID,
  acceptedReach: 'hub-local',
  texts: ['hello'],
  from: 'en',
  to: 'it',
}
const LOOKS = { question: 'k1' }
const HOME_ANSWER = {
  destinations: [{ destinationId: 'd1', usesYourData: false }],
  answer: 'allow',
}
const CHOICE = { ability: 'chat', choice: 'auto' }
const KEY = 'made-up-key-0123456789'
const OWN_ADD = { service: 'mistral', key: KEY, models: ['m1'], usesYourData: false }
const OWN_ID = { accountId: 'o-1' }
/** What a person does with accounts of their own (planning#1699). */
const OWN: readonly (readonly [string, Record<string, unknown>])[] = [
  ['getOwnAccounts', {}],
  ['testOwnKey', { service: 'mistral', key: KEY }],
  ['addOwnAccount', OWN_ADD],
  ['changeOwnKey', { ...OWN_ID, key: KEY }],
  ['updateOwnAccount', { ...OWN_ID, usesYourData: true }],
  ['retryOwnAccount', OWN_ID],
  ['removeOwnAccount', OWN_ID],
]
/** The two a person keeps without the feature: which accounts they have, and removing one. */
const ALWAYS_OWN: ReadonlySet<string> = new Set(['getOwnAccounts', 'removeOwnAccount'])
const OWN_ADMIN: readonly (readonly [string, Record<string, unknown>])[] = [
  ['getOwnAccountsOverview', {}],
  ['setOwnAccountsAllowed', { allowed: false }],
  ['removeUser', { userId: 'u1' }],
]
const RUNS: readonly (readonly [string, unknown])[] = [
  ['aiAssist.generate', GENERATE],
  ['aiAssist.translate', TRANSLATE],
  ['aiAssist.cancel', { requestId: REQUEST_ID }],
  ['aiAssist.getChatLooks', LOOKS],
  ['aiAssist.getHomeConsent', {}],
  ['aiAssist.answerHomeConsent', HOME_ANSWER],
  ['aiAssist.getChoices', {}],
  ['aiAssist.setChoice', CHOICE],
  ['aiAssist.setOwnFirst', { ownFirst: false }],
  ...OWN.filter(([method]) => !ALWAYS_OWN.has(method)).map(
    ([method, input]) => [`aiAssist.${method}`, input] as const,
  ),
]
const ADMIN_PATHS: readonly (readonly [string, unknown])[] = [
  ...OWN_ADMIN.map(([method, input]) => [`aiAssist.${method}`, input] as const),
  ['aiAssist.getPolicy', {}],
  ['aiAssist.getPeopleUsage', {}],
  [
    'aiAssist.setPolicy',
    {
      automatic: { chat: ['ai:p1'] },
      features: {},
      runsPerMinute: 6,
      concurrentPerPerson: 1,
      dailyTokensPerPerson: 50_000,
      maxInputChars: 6000,
      maxOutputChars: 4000,
      maxBatch: 20,
      revision: 'r1',
      onlineDestinations: {},
    },
  ],
]

interface Seen {
  readonly method: string
  readonly input: unknown
}

function recordingProvider(seen: Seen[]): IAiAssistProvider {
  return {
    getAvailability: async (input) => {
      seen.push({ method: 'getAvailability', input })
      return { state: 'unknown' }
    },
    generate: async (input) => {
      seen.push({ method: 'generate', input })
      return { status: 'error' }
    },
    translate: async (input) => {
      seen.push({ method: 'translate', input })
      return { status: 'error' }
    },
    cancel: async (input) => {
      seen.push({ method: 'cancel', input })
    },
    getChatLooks: async (input) => {
      seen.push({ method: 'getChatLooks', input })
      return null
    },
    getHomeConsent: async (input) => {
      seen.push({ method: 'getHomeConsent', input })
      return null
    },
    answerHomeConsent: async (input) => {
      seen.push({ method: 'answerHomeConsent', input })
    },
    getChoices: async (input) => {
      seen.push({ method: 'getChoices', input })
      return {
        chat: 'auto',
        talk: 'auto',
        read: 'auto',
        'make-pictures': 'auto',
        notAvailable: [],
        ownFirst: true,
      }
    },
    setChoice: async (input) => {
      seen.push({ method: 'setChoice', input })
      return { status: 'saved' }
    },
    setOwnFirst: async (input) => {
      seen.push({ method: 'setOwnFirst', input })
    },
    getOwnAccounts: async (input) => {
      seen.push({ method: 'getOwnAccounts', input })
      return { allowed: true, mayUse: true, services: [], accounts: [] }
    },
    testOwnKey: async (input) => {
      seen.push({ method: 'testOwnKey', input })
      return { status: 'key-refused' }
    },
    addOwnAccount: async (input) => {
      seen.push({ method: 'addOwnAccount', input })
      return { status: 'key-refused' }
    },
    changeOwnKey: async (input) => {
      seen.push({ method: 'changeOwnKey', input })
      return { status: 'key-refused' }
    },
    updateOwnAccount: async (input) => {
      seen.push({ method: 'updateOwnAccount', input })
      return { status: 'gone' }
    },
    retryOwnAccount: async (input) => {
      seen.push({ method: 'retryOwnAccount', input })
      return { status: 'gone' }
    },
    removeOwnAccount: async (input) => {
      seen.push({ method: 'removeOwnAccount', input })
      return { status: 'removed' }
    },
    getOwnAccountsOverview: async (input) => {
      seen.push({ method: 'getOwnAccountsOverview', input })
      return { allowed: true, people: [] }
    },
    setOwnAccountsAllowed: async (input) => {
      seen.push({ method: 'setOwnAccountsAllowed', input })
    },
    removeUser: async (input) => {
      seen.push({ method: 'removeUser', input })
      return { removed: 0 }
    },
    getPolicy: async () => {
      throw new Error('not reached')
    },
    setPolicy: async () => {
      throw new Error('not reached')
    },
    getPeopleUsage: async () => [],
  }
}

function callerOf(seen: readonly Seen[]): CapCaller | undefined {
  const input = seen.at(-1)?.input
  if (typeof input !== 'object' || input === null || !('caller' in input)) return undefined
  const caller: unknown = input.caller
  if (typeof caller !== 'object' || caller === null) return undefined
  if (!('userId' in caller) || !('isAdmin' in caller)) return undefined
  const { userId, isAdmin } = caller
  if (typeof userId !== 'string' || typeof isAdmin !== 'boolean') return undefined
  const features =
    'features' in caller && Array.isArray(caller.features)
      ? caller.features.filter((f): f is string => typeof f === 'string')
      : undefined
  return { userId, isAdmin, ...(features !== undefined ? { features } : {}) }
}

describe('ai-assist: the ai.assist feature gates the runs (D1132)', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('the feature is declared for the viewer app and on for admin and viewer by default', () => {
    const feature = FEATURE_CATALOG.find((f) => f.id === AI_ASSIST_FEATURE)
    expect(feature?.app).toBe('viewer')
    expect(feature?.defaultRoles).toEqual(['admin', 'viewer'])
  })

  it('a person holds it by default and reaches generate, translate and cancel', () => {
    for (const [path, input] of RUNS) {
      expect(checkScopeAccess(grants(ALL), path, input, lookup).ok).toBe(true)
    }
  })

  it('a person whose feature was revoked is refused every run, by name', () => {
    for (const [path, input] of RUNS) {
      const verdict = checkScopeAccess(grants(ALL, REVOKED), path, input, lookup)
      expect(verdict.ok).toBe(false)
      if (!verdict.ok) expect(verdict.reason).toContain(`'${AI_ASSIST_FEATURE}' feature`)
    }
  })

  it('the same person still reads getAvailability: the refusal is a value, not a throw', () => {
    expect(checkScopeAccess(grants(ALL, REVOKED), 'aiAssist.getAvailability', {}, lookup).ok).toBe(
      true,
    )
  })

  it('a person whose feature was revoked still sees and removes their own accounts', () => {
    for (const [method, input] of OWN) {
      const verdict = checkScopeAccess(grants(ALL, REVOKED), `aiAssist.${method}`, input, lookup)
      expect([method, verdict.ok]).toEqual([method, ALWAYS_OWN.has(method)])
      if (!ALWAYS_OWN.has(method)) continue
      const device: readonly UserScope[] = DEVICE_EXTENSION_GRANTS
      expect(checkScopeAccess(device, `aiAssist.${method}`, input, lookup).ok).toBe(false)
    }
  })

  it('a person is refused the policy and the per-person usage', () => {
    for (const [path, input] of ADMIN_PATHS) {
      expect(checkScopeAccess(grants(ALL), path, input, lookup).ok).toBe(false)
    }
  })

  it('a device credential reaches no method of the cap', () => {
    // The `device-extension` marker carries no grant of its own: the matcher sees these alone.
    const scopes: readonly UserScope[] = DEVICE_EXTENSION_GRANTS
    for (const [path, input] of [...RUNS, ...ADMIN_PATHS]) {
      expect(checkScopeAccess(scopes, path, input, lookup).ok).toBe(false)
    }
    expect(checkScopeAccess(scopes, 'aiAssist.getAvailability', {}, lookup).ok).toBe(false)
  })
})

describe('ai-assist: what the router hands the provider', () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('injects the session caller, with the features a person holds', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
    const person = makeCtx('user', { interactive: true, scopes: [...grants(ALL)] })
    const outcome = await invokeProcedure(router, 'getAvailability', person, {})
    expect(outcome.ok).toBe(true)
    const caller = callerOf(seen)
    expect(caller?.userId).toBe('user-user')
    expect(caller?.isAdmin).toBe(false)
    expect(caller?.features).toContain(AI_ASSIST_FEATURE)
  })

  it('a revoked person arrives without the feature, so the provider can answer hub-not-permitted', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
    const person = makeCtx('user', { interactive: true, scopes: [...grants(ALL, REVOKED)] })
    await invokeProcedure(router, 'getAvailability', person, {})
    expect(callerOf(seen)?.features).not.toContain(AI_ASSIST_FEATURE)
  })

  it('a caller the client sends never reaches the provider', async () => {
    const forged = { userId: 'someone-else', isAdmin: true }
    for (const [method, input] of [
      ['getAvailability', { caller: forged }],
      ['generate', { ...GENERATE, caller: forged }],
      ['cancel', { requestId: REQUEST_ID, caller: forged }],
      ['getChatLooks', { ...LOOKS, caller: forged }],
      ['answerHomeConsent', { ...HOME_ANSWER, caller: forged }],
      ['getChoices', { caller: forged }],
      ['setChoice', { ...CHOICE, caller: forged }],
      ['setOwnFirst', { ownFirst: false, caller: forged }],
    ] as const) {
      const seen: Seen[] = []
      const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
      await invokeProcedure(router, method, makeCtx('user'), input)
      // Either the closed input refused it, or the router replaced it: never the forged one.
      for (const call of seen) expect(callerOf([call])?.userId).toBe('user-user')
      for (const call of seen) expect(callerOf([call])?.isAdmin).toBe(false)
    }
  })

  it('all yeses are taken back without a name, and nothing else is said without one', async () => {
    const heard = async (answer: string): Promise<boolean> => {
      const seen: Seen[] = []
      const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
      const input = { destinations: [], answer }
      const outcome = await invokeProcedure(router, 'answerHomeConsent', makeCtx('user'), input)
      expect(seen).toHaveLength(outcome.ok ? 1 : 0)
      return outcome.ok
    }
    expect(await heard('ask-again')).toBe(true)
    expect(await heard('allow')).toBe(false)
    expect(await heard('not-this-time')).toBe(false)
  })

  it('no anonymous call reaches the provider', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
    for (const [method, input] of [
      ['getAvailability', {}],
      ['generate', GENERATE],
      ['translate', TRANSLATE],
      ['cancel', { requestId: REQUEST_ID }],
      ['getChatLooks', LOOKS],
      ['answerHomeConsent', HOME_ANSWER],
      ['getChoices', {}],
      ['setChoice', CHOICE],
      ['setOwnFirst', { ownFirst: false }],
    ] as const) {
      const outcome = await invokeProcedure(router, method, makeCtx('anonymous'), input)
      expect(outcome.ok).toBe(false)
    }
    expect(seen).toEqual([])
  })

  it('the run inputs are closed: a profile, a consumer or a sampling value is a 400', async () => {
    const seen: Seen[] = []
    const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
    for (const extra of [
      { profileId: 'p1' },
      { consumer: 'x' },
      { temperature: 0 },
      { system: 'x' },
      { addonId: 'ai' },
    ]) {
      const generate = await invokeProcedure(router, 'generate', makeCtx('user'), {
        ...GENERATE,
        ...extra,
      })
      expect(generate).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
      const translate = await invokeProcedure(router, 'translate', makeCtx('user'), {
        ...TRANSLATE,
        ...extra,
      })
      expect(translate).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
    }
    expect(seen).toEqual([])
  })

  it('an administrator-only method refuses a person at the router too', async () => {
    const router = buildCapRouterForTest('ai-assist', () => recordingProvider([]))
    for (const method of ['getPolicy', 'getPeopleUsage']) {
      const outcome = await invokeProcedure(router, method, makeCtx('user'), {})
      expect(outcome.ok).toBe(false)
    }
  })
})

describe("ai-assist: a person's own accounts at the router (planning#1699)", () => {
  beforeEach(async () => {
    await installPolicy()
  })
  afterEach(removePolicy)

  it('the person is the one of the session, and no input can name another', async () => {
    for (const [method, input] of OWN) {
      const seen: Seen[] = []
      const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
      expect((await invokeProcedure(router, method, makeCtx('user'), input)).ok).toBe(true)
      expect(callerOf(seen)?.userId).toBe('user-user')
      for (const extra of [{ userId: 'someone-else' }, { baseUrl: 'https://elsewhere.example' }]) {
        const outcome = await invokeProcedure(router, method, makeCtx('user'), {
          ...input,
          ...extra,
        })
        expect(outcome).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
      }
      expect(seen).toHaveLength(1)
    }
  })

  it('a refused input is not told with the key that was in it', async () => {
    const router = buildCapRouterForTest('ai-assist', () => recordingProvider([]))
    const planted = 'made-up key with a space 0123456789'
    for (const [method, input] of OWN.filter(([, one]) => 'key' in one)) {
      for (const key of [planted, `${KEY}\n${KEY}`, KEY.repeat(40), { nested: KEY }, [KEY]]) {
        const outcome = await invokeProcedure(router, method, makeCtx('user'), { ...input, key })
        expect(outcome).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
        const told = JSON.stringify(outcome)
        expect(told).not.toContain(KEY)
        expect(told).not.toContain('made-up')
      }
    }
  })

  it('the overview, the switch and the removal of a person are for an administrator', async () => {
    for (const [method, input] of OWN_ADMIN) {
      const seen: Seen[] = []
      const router = buildCapRouterForTest('ai-assist', () => recordingProvider(seen))
      for (const who of ['user', 'anonymous'] as const) {
        expect((await invokeProcedure(router, method, makeCtx(who), input)).ok).toBe(false)
      }
      expect(seen).toEqual([])
      expect((await invokeProcedure(router, method, makeCtx('admin'), input)).ok).toBe(true)
    }
  })
})
