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
  'en/form': 'ca1a03acbc905330ecc3a14de588f77a9c1d3624a8dd8dfef469660c051d8da1',
  'en/invalid_url': '67154f69ed560deec56b2d49cde0c9219bba52abbdbe49090e47cbc1086492ea',
  'en/not_https': '96e0242f41de5a9d90bcbc87c3c70f54ec44a5ff3508de7d7942af4db41b6634',
  'en/local_address': 'c93e6db95b2cb787fb3e9bdb6df3761c42c44dfeb28cf0060a6f401f67559512',
  'en/unreachable': 'ac2d8df4862949409fe23955463bec3022756aa8f416e2b056f7090f10867ac5',
  'en/tls_error': 'a301dd2769e0f1eca411a04beab20ebf4fc067b4ea99592b5d7d06815a15d400',
  'en/not_dominevo': 'dc142914d455729e4f015f4dfa76ceae878db4304571eee20d6b25632e52c4ba',
  'en/integration_missing': 'eaafa930d813eacb311df53ab16da720e170e970888e66d563dca0928b031452',
  'en/hub_starting': '96e5538687956bcbaf446fa4da280441c6ec17303b5e14fdd20c2515d5f82e4f',
  'it/form': 'bd97b89b20f32481ed5d0b65a68ffc5db072e81dfee19e3d912ece5da10ee738',
  'it/invalid_url': 'e20ee9ee40df5aa3f2daaf8f1b36d2b30a0bdac8f1ae9267683211b68d55434d',
  'it/not_https': '0e57327fc08060ea1b9ee28958303ff0f315d5f3e129673664b7f8cd3c2d5128',
  'it/local_address': 'a4422a826ccf4283e45a472eb59a74ef080c8a5cc04a351c00545d8998983aac',
  'it/unreachable': 'd652ebb896e45cfde1b81eb27bb646b619d97df8cb0b72620344280f022b127d',
  'it/tls_error': '60761d19a58f4443cc62e4dbb70412c15e2d297cd854f6dfceaaf71905af367d',
  'it/not_dominevo': '5c110f8b30f9524c565fd9a4b4b32a2d20b8c2fab70507a6a480c083482211b8',
  'it/integration_missing': '0ca0f8f43447a0c259ed4237ee63cdb48658f64222daccebd1935b570af486c8',
  'it/hub_starting': '0f823df2c8e745a986df3cb67794f3237c4f751e38e1d30781f44133e049bb4c',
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
