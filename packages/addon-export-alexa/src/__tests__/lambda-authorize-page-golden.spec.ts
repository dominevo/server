/**
 * The `/authorize` page, byte for byte, in en and it.
 *
 * The digests were captured from the page when its texts were literals inside
 * `authorize-page.js`; they now live in one JSON file per language beside it.
 * A word moved, an escape lost or a key order changed shows up here.
 */
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

interface FakeResponse {
  readonly ok: boolean
  readonly status: number
  text(): Promise<string>
}
type FetchFn = (url: string) => Promise<FakeResponse>
interface PageDeps {
  readonly fetch?: FetchFn
  readonly log: {
    warn(message: string, fields?: Record<string, unknown>): void
  }
  readonly env: Record<string, string>
}
interface PageResult {
  readonly statusCode: number
  readonly body: string
}
interface PageModule {
  handleAuthorizePage(
    event: { rawQueryString: string; headers: Record<string, string> },
    deps: PageDeps,
  ): Promise<PageResult>
  readonly STRINGS: unknown
}

function isPageModule(value: unknown): value is PageModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'handleAuthorizePage' in value &&
    typeof value.handleAuthorizePage === 'function' &&
    'STRINGS' in value
  )
}

function loadPage(): PageModule {
  const loaded: unknown = require('../../lambda-template/authorize-page.js')
  if (!isPageModule(loaded)) throw new Error('authorize-page.js does not export the page API')
  return loaded
}

const page = loadPage()

function reply(body: unknown): FakeResponse {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return { ok: true, status: 200, text: async () => text }
}

interface Case {
  readonly hubUrl: string
  readonly fetch?: FetchFn
}

const CASES: Readonly<Record<string, Case>> = {
  form: { hubUrl: '' },
  invalid_url: { hubUrl: 'nonsense' },
  not_https: { hubUrl: 'http://hub.example.test' },
  local_address: { hubUrl: 'https://192.168.1.5' },
  unreachable: {
    hubUrl: 'https://hub.example.test',
    fetch: async () => {
      throw new Error('boom')
    },
  },
  tls_error: {
    hubUrl: 'https://hub.example.test',
    fetch: async () => {
      throw Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' })
    },
  },
  not_dominevo: {
    hubUrl: 'https://hub.example.test',
    fetch: async () => reply('plain'),
  },
  integration_missing: {
    hubUrl: 'https://hub.example.test',
    fetch: async () => reply({ integrations: [], complete: true }),
  },
  hub_starting: {
    hubUrl: 'https://hub.example.test',
    fetch: async () => reply({ integrations: [], complete: false }),
  },
}

const GOLDEN: Readonly<Record<string, string>> = {
  'en/form': '62bb44dbcb31694f23d5cf8b25c378e2a5a0bc139e8080ae45b4ce411b6999f6',
  'en/invalid_url': '175c73db52e34be8fbef9fdc84cf5bfc82593dc802c3ed192d751ba1aa51825c',
  'en/not_https': '08043b6ea47124ffb39033b1b20ebe42694f41de8ddcbcdf8fbd61475bcd47ac',
  'en/local_address': '5e3390a8c2ed9a3d925ea080c67e48ca6446d6ded0967cf4b64a82259dc1a061',
  'en/unreachable': '4a880efa524ea10108f79bb72d27294a8ed441e8fbefface3e1e2eb6a8c3f226',
  'en/tls_error': '8fee11cd71c5db23c9995858f622b77ada1be9b96e4dcff4582db9c6fdaa19b8',
  'en/not_dominevo': '79aa6323ddbaa4a7b494b46f9b82dad563e42a4579ef8a9185293ff533f44f44',
  'en/integration_missing': '648c21aae6d137f0d01607447bab872fdc6b669ba688f5cf84705928bf068388',
  'en/hub_starting': '32d8b96362692afcdb2b7b05350a358c2012d39380ad83f5864776470d28f840',
  'it/form': 'c443b4e537a2d816a22bf77bea37bfc332ccc76a8da95863214ec4f782613467',
  'it/invalid_url': '87eb2f403c014554522119a2777419f2071f2974ec742cbdb9637d23cce358c1',
  'it/not_https': 'c7f0da718592545f9456fa08f60d6aea77c0bb9af441ea65b3ab02b3acfc5c69',
  'it/local_address': 'f215e5a8583bfe3340663845088eee20254e95d9b19302df5b0d30828a1b2094',
  'it/unreachable': 'fe7f7535d5543982bb42979054901e7c65407aa7de9d7208d9d520ea440fafbc',
  'it/tls_error': 'd58bfc408ab61623bab894a0547119d265dc812162edb07ec9198f7726869e88',
  'it/not_dominevo': 'aee1e3a86cf4d9c14678c0f6b20c1620f83931327ab8feae5a189087989d0740',
  'it/integration_missing': '210f455263e6dab0f0a95ff3473f4bedbcf2b2cbe84485960ff1d11ec57e1a7a',
  'it/hub_starting': 'fe5a29dda30d953429fb8cf9a81a1782d714d5a17657318f535a0c0be7d4d560',
}

const STRINGS_DIGEST = '5b0456f773484e7d07b2a2063e981f5c2dc937c022909859bddb000ea2ea6821'

const digest = (text: string): string => createHash('sha256').update(text).digest('hex')

describe('the /authorize page is byte-identical', () => {
  it.each(Object.keys(GOLDEN))('%s', async (id) => {
    const [lang, name] = id.split('/')
    const found = name === undefined ? undefined : CASES[name]
    expect(found).toBeDefined()
    if (lang === undefined || found === undefined) return
    const query = new URLSearchParams({
      lang,
      state: 'st<tag>',
      hubUrl: found.hubUrl,
    })
    const result = await page.handleAuthorizePage(
      { rawQueryString: query.toString(), headers: {} },
      { fetch: found.fetch, log: { warn: () => undefined }, env: {} },
    )
    expect(result.statusCode).toBe(200)
    expect(digest(result.body)).toBe(GOLDEN[id])
  })

  it('exports the same strings, in the same key order', () => {
    expect(digest(JSON.stringify(page.STRINGS))).toBe(STRINGS_DIGEST)
  })
})
