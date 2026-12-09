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
  'en/form': 'b8d631f6d23561d777c483efe76070c10946681d065d9d0e6dc74bff49b7b842',
  'en/invalid_url': '69ccff1386d381e21192178a78c18a211e3e90636cbebf2948811a72b4cc2134',
  'en/not_https': 'c1d8c737acd6aed78269b38541bf9206cf453a1f3af62fc95e7f687c1239dadd',
  'en/local_address': 'afe85c5f10835a5d6f0c376abd3c913962091de0e2fbc4ac395052534fa44411',
  'en/unreachable': '9154a2f879dd54881dc05c12ee407efc6132c153fbe80c668a922ad9710c21a7',
  'en/tls_error': '4f1340ee15098fc8c1952df03aa024f10d507c56a3e7b0931dcb72739da4e0ca',
  'en/not_dominevo': '4b395281f7a364a8af313f3ae8941ebf87043a80c8dab51288e48c9f4a1a296f',
  'en/integration_missing': 'fe02cbe2b204aca270a52743cdc4cbadf2a3440ab74a3132b9df58a1e0a97ad4',
  'en/hub_starting': '31ed1e377663be46ad90a0f8219035e68c0784b36a4d321a61a1c2aa01b593d0',
  'it/form': '2c9bf41d2fa81cf5d2d71aac55964f3b87efdf986570eb5f7998002dc7f48126',
  'it/invalid_url': '38b5d09b51768c358c8c2b9257fe96edb355843d2f99efa3f41668194892e6d2',
  'it/not_https': '6d8ac2050eda43a61d377c6a7af4f3e47d68fd6d349d7371e867ae4f8d57c9bf',
  'it/local_address': '2a2aa42c9e63cfdaa3c5cb2655a2679f2f5d111ff2b8dc3d2115288e0e4c974e',
  'it/unreachable': '595b505fe8ac031454009eafb965fc484cbe995fcff98e545e0f3ed989ffc363',
  'it/tls_error': 'dec24548a53217817e9dbdd2491d230253993df9f1a5afb5fbac8bf22c7e5ee8',
  'it/not_dominevo': '9c70802c2506d7da4d0e1c7d843187dbfd978a41ee85accee55b5b00ea2e270e',
  'it/integration_missing': '7e1e95a97a82e4d100a41ea3ffb619a2c6ece3344be419aaa0380af038e5510c',
  'it/hub_starting': '920bef911b2d43914833b76886552f2fbe4b318ab9f24823ef74a5441bc73e9e',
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
