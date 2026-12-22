/**
 * planning#1469: the shared public Lambda never names a skill, so on a hub whose skill has a
 * minted id the whole chain (route, ingress check, account-link token) must reach it as the
 * DEFAULT skill. These specs run the real routes over skills assembled the way the addon
 * assembles them: `pickSkillOutcome` for the route, `resolveDefaultSkill` for "is this the
 * default", `effectiveAlexaSettings` for the ingress check.
 */
import type { AddonContext, AddonHttpReply, AddonHttpRequest, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, effectiveAlexaSettings, type SkillMode } from '../alexa-settings.js'
import { BROKER_HEADER, buildRoutes, type HttpRouteDeps, type RoutedSkill } from '../http-server.js'
import { pickSkillOutcome, resolveDefaultSkill } from '../instance-routing.js'
import { judgeTokenInstance } from '../token-instance.js'

const BROKER = 'https://broker.example.test'
const MINTED = 'alexa-skill-3f9a1c'
const OTHER = 'alexa-skill-77be02'

interface SkillSpec {
  readonly id: string
  readonly skillMode: SkillMode
  readonly linkedUsers?: readonly string[]
}

interface Claim {
  readonly userId: string
  readonly username: string
  readonly scopes: readonly unknown[]
  readonly instanceId?: string
}

const claim = (instanceId?: string): Claim => ({
  userId: 'u1',
  username: 'op',
  scopes: [{ type: 'category', target: 'device', access: ['view', 'create'] }],
  ...(instanceId !== undefined ? { instanceId } : {}),
})

interface Sent {
  status: number
  body: unknown
}

function hub(skills: readonly SkillSpec[], token: Claim) {
  const warns: string[] = []
  const advertised: string[] = []
  const upserts: string[] = []
  const logger: IScopedLogger = {
    debug() {},
    info() {},
    warn(message) {
      warns.push(message)
    },
    error() {},
    child() {
      return logger
    },
    withTags() {
      return logger
    },
  }
  const ctx = {
    api: { userManagement: { oauthVerifyAccessToken: { query: async () => token } } },
  } as unknown as AddonContext
  const entries = skills.map((s) => ({
    id: s.id,
    enabled: true,
    ingressToken: `ingress-${s.id}`,
    skillMode: s.skillMode,
  }))
  const defaultId = (): string | null => {
    const r = resolveDefaultSkill(entries)
    return r.kind === 'resolved' ? r.id : null
  }
  const routed = (spec: SkillSpec): RoutedSkill => {
    const hasLinkedUser = (userId: string): boolean => (spec.linkedUsers ?? []).includes(userId)
    const isDefaultSkill = (): boolean => defaultId() === spec.id
    return {
      id: spec.id,
      // Every skill starts with the enforcement on (a new skill's stored default).
      getSettings: () =>
        effectiveAlexaSettings({
          ...DEFAULT_CONFIG,
          skillMode: spec.skillMode,
          enforceIngressToken: true,
          ingressToken: `ingress-${spec.id}`,
        }),
      directiveDeps: {} as RoutedSkill['directiveDeps'],
      hasLinkedUser,
      isDefaultSkill,
      lwaTokensCallbackDeps: {
        ctx,
        logger,
        upsertToken: async (input) => {
          upserts.push(input.userId)
        },
        recordLinkedAccount: async () => {},
        instanceId: spec.id,
        judgeInstance: (caller) =>
          judgeTokenInstance(caller, { id: spec.id, isDefaultSkill, hasLinkedUser }),
      },
      onBrokerAdvertised: (url: string) => advertised.push(url),
    }
  }
  const deps: HttpRouteDeps = {
    ctx,
    logger,
    resolveSkill: (lookup) => {
      const out = pickSkillOutcome(entries, lookup)
      const spec = out.kind === 'picked' ? skills.find((s) => s.id === out.skill.id) : undefined
      return spec === undefined ? null : routed(spec)
    },
    noSkillReason: (lookup) => {
      const out = pickSkillOutcome(entries, lookup)
      return out.kind === 'none' ? out.reason : undefined
    },
    snapshotRoute: {} as never,
    knownOrigins: async () => ({ ok: true, origins: new Set<string>() }),
    publicEndpoint: async () => ({ ok: true, origin: 'https://hub.example.org' }),
  }
  return { warns, advertised, upserts, deps }
}

async function call(
  h: ReturnType<typeof hub>,
  path: string,
  body: unknown,
  opts: { instanceId?: string; headers?: Record<string, string> } = {},
): Promise<Sent> {
  const route = buildRoutes(h.deps).find((r) => r.path === path && r.perInstance === true)
  if (route === undefined) throw new Error(`no route ${path}`)
  const sent: Sent = { status: 0, body: null }
  const reply = {
    code(status: number) {
      sent.status = status
      return reply
    },
    send(b: unknown) {
      sent.body = b
      return reply
    },
  }
  await route.handler(
    {
      params: {},
      query: {},
      body,
      headers: { authorization: 'Bearer tok', ...opts.headers },
      ...(opts.instanceId !== undefined ? { instanceId: opts.instanceId } : {}),
    } as unknown as AddonHttpRequest,
    reply as unknown as AddonHttpReply,
  )
  return sent
}

const DIRECTIVE = {
  directive: {
    header: { namespace: 'Alexa.Discovery', name: 'Discover' },
    payload: { scope: { token: 'tok' } },
  },
}
const BROKER_LINK = {
  brokerUrl: BROKER,
  brokerCredential: 'cred',
  lwaAccessToken: 'at',
  expiresAt: 1,
}
const LWA_TOKENS = { lwaAccessToken: 'a', lwaRefreshToken: 'r', expiresAt: 1 }
const WITH_BROKER = { [BROKER_HEADER]: BROKER }

describe('a fresh hub: one public skill with a minted id, enforceIngressToken true (planning#1469)', () => {
  const skills: readonly SkillSpec[] = [{ id: MINTED, skillMode: 'public' }]

  it('broker-link, no instance in the path, no header: served and stored', async () => {
    const h = hub(skills, claim())
    const sent = await call(h, '/oauth/broker-link', BROKER_LINK)
    expect(sent.status).toBe(200)
    expect(h.upserts).toEqual(['u1'])
  })

  it('lwa-tokens: served and stored', async () => {
    const h = hub(skills, claim())
    const sent = await call(h, '/oauth/lwa-tokens', LWA_TOKENS)
    expect(sent.status).toBe(200)
    expect(h.upserts).toEqual(['u1'])
  })

  it('a directive whose token names no instance is served by it', async () => {
    const h = hub(skills, claim())
    const sent = await call(h, '/directive', DIRECTIVE, { headers: WITH_BROKER })
    expect(JSON.stringify(sent.body)).not.toContain('INVALID_AUTHORIZATION_CREDENTIAL')
    expect(h.advertised).toEqual([BROKER])
  })

  it('a token naming the minted id is served too (the oauth descriptor keeps listing it)', async () => {
    const h = hub(skills, claim(MINTED))
    await call(h, '/directive', DIRECTIVE, { headers: WITH_BROKER })
    expect(h.advertised).toEqual([BROKER])
  })

  it('a token naming another instance is still refused', async () => {
    const h = hub(skills, claim(OTHER))
    const sent = await call(h, '/oauth/broker-link', BROKER_LINK)
    expect(sent.status).toBe(403)
    expect(sent.body).toMatchObject({ error: 'token-instance-mismatch' })
    expect(h.upserts).toEqual([])
  })
})

describe('an upgraded hub keeps working as before', () => {
  it('export-alexa in public mode serves an unstated token with no ingress header', async () => {
    const h = hub([{ id: 'export-alexa', skillMode: 'public' }], claim())
    expect((await call(h, '/oauth/broker-link', BROKER_LINK)).status).toBe(200)
    await call(h, '/directive', DIRECTIVE, { headers: WITH_BROKER })
    expect(h.advertised).toEqual([BROKER])
  })

  it('a later skill is still refused an unstated token of a user it never linked', async () => {
    const h = hub(
      [
        { id: 'export-alexa', skillMode: 'public' },
        { id: MINTED, skillMode: 'public' },
      ],
      claim(),
    )
    const sent = await call(h, '/oauth/lwa-tokens', LWA_TOKENS, { instanceId: MINTED })
    expect(sent.status).toBe(403)
    expect(sent.body).toMatchObject({ error: 'token-instance-unstated' })
  })
})

describe('which skill is the default', () => {
  it('export-alexa disabled (absent) and one enabled public skill: that one answers', async () => {
    const h = hub([{ id: OTHER, skillMode: 'public' }], claim())
    expect((await call(h, '/oauth/broker-link', BROKER_LINK)).status).toBe(200)
  })

  it('two public minted skills: the request is refused and the log names the ambiguity', async () => {
    const h = hub(
      [
        { id: MINTED, skillMode: 'public' },
        { id: OTHER, skillMode: 'public' },
      ],
      claim(),
    )
    const sent = await call(h, '/oauth/broker-link', BROKER_LINK)
    expect(sent.status).toBe(404)
    expect(sent.body).toEqual({ error: 'unknown_skill_instance' })
    expect(h.warns.join('\n')).toContain('ambiguous-default-skill')
  })

  it('one public and one custom minted skill: the public one answers, the custom one does not', async () => {
    const skills: readonly SkillSpec[] = [
      { id: MINTED, skillMode: 'custom' },
      { id: OTHER, skillMode: 'public' },
    ]
    const h = hub(skills, claim())
    expect((await call(h, '/oauth/broker-link', BROKER_LINK)).status).toBe(200)
    // The custom skill is not the default: an unstated token is refused there.
    const custom = hub(skills, claim())
    const refused = await call(custom, '/oauth/lwa-tokens', LWA_TOKENS, {
      instanceId: MINTED,
      headers: { 'x-dominevo-ingress': `ingress-${MINTED}` },
    })
    expect(refused.body).toMatchObject({ error: 'token-instance-unstated' })
  })
})

describe('the ingress token', () => {
  it('a custom skill still enforces it: no header is a 401, its own token passes', async () => {
    const skills: readonly SkillSpec[] = [{ id: MINTED, skillMode: 'custom' }]
    const h = hub(skills, claim())
    const refused = await call(h, '/oauth/broker-link', BROKER_LINK, { instanceId: MINTED })
    expect(refused.status).toBe(401)
    expect(refused.body).toEqual({ error: 'invalid_ingress_token' })
    const ok = await call(h, '/oauth/broker-link', BROKER_LINK, {
      instanceId: MINTED,
      headers: { 'x-dominevo-ingress': `ingress-${MINTED}` },
    })
    expect(ok.status).toBe(200)
  })

  it('a public skill never enforces it, whatever its id, reached by its own path too', async () => {
    const h = hub([{ id: MINTED, skillMode: 'public' }], claim(MINTED))
    expect((await call(h, '/oauth/broker-link', BROKER_LINK, { instanceId: MINTED })).status).toBe(
      200,
    )
  })
})
