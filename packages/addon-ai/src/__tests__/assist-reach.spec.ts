/**
 * Where a person's text goes (planning#1520). The rule under test is one-sided: local only when
 * positively known, everything else an online service. Every "cloud" row below that is not an
 * obvious public host is a way a wrong "local" was reachable.
 */
import { describe, expect, it } from 'vitest'
import { isLocalBaseUrl, reachOfProfile, reachWithin } from '../assist/reach.js'
import { PROVIDER_TYPES, providerTypeOf } from '../catalog/provider-types.js'
import { makeProfile } from './support/profile.js'

const CLOUD_TYPES = [
  'anthropic',
  'openai',
  'google',
  'mistral',
  'xai',
  'deepseek',
  'openrouter',
  'groq',
] as const
const URL_TYPES = ['lmstudio', 'ollama', 'mlx-llamacpp', 'openai-compatible'] as const

function profileOfType(type: string, overrides: Record<string, unknown> = {}) {
  const spec = providerTypeOf(type)
  if (spec === null) throw new Error(`no such type ${type}`)
  return makeProfile({ kind: spec.kind, providerType: type, baseUrl: undefined, ...overrides })
}

describe('reach of a profile', () => {
  it('covers every type of the catalog (a new type must be placed here)', () => {
    const placed = [...CLOUD_TYPES, ...URL_TYPES, 'managed-local', 'apple-foundation']
    expect([...PROVIDER_TYPES.map((t) => t.type)].sort()).toEqual([...placed].sort())
  })

  it.each(CLOUD_TYPES)('%s is an online service, whatever address it is given', (type) => {
    expect(reachOfProfile(profileOfType(type))).toBe('hub-cloud')
    expect(reachOfProfile(profileOfType(type, { baseUrl: 'http://192.168.1.5:8080/v1' }))).toBe(
      'hub-cloud',
    )
  })

  it('a model a node of the cluster runs is local', () => {
    expect(
      reachOfProfile(
        makeProfile({
          kind: 'managed-local',
          providerType: 'managed-local',
          baseUrl: undefined,
          providerConfig: { nodeId: 'hub' },
        }),
      ),
    ).toBe('hub-local')
    expect(
      reachOfProfile(
        makeProfile({
          kind: 'apple-foundation',
          providerType: 'apple-foundation',
          baseUrl: undefined,
          model: 'apple-system',
          providerConfig: { nodeId: 'mac' },
        }),
      ),
    ).toBe('hub-local')
  })

  it.each(URL_TYPES)('%s is judged by the address it dials', (type) => {
    expect(reachOfProfile(profileOfType(type, { baseUrl: 'http://192.168.1.5:1234/v1' }))).toBe(
      'hub-local',
    )
    expect(reachOfProfile(profileOfType(type, { baseUrl: 'https://api.example.com/v1' }))).toBe(
      'hub-cloud',
    )
  })

  it.each(URL_TYPES)('%s with no address set is not assumed to be this machine', (type) => {
    expect(reachOfProfile(profileOfType(type))).toBe('hub-cloud')
  })

  it('no profile, an unknown type, a missing type and a type that is not the kind are cloud', () => {
    expect(reachOfProfile(null)).toBe('hub-cloud')
    const local = { baseUrl: 'http://192.168.1.5:1234/v1' }
    expect(reachOfProfile(makeProfile({ ...local, providerType: 'made-up' }))).toBe('hub-cloud')
    expect(reachOfProfile(makeProfile({ ...local, providerType: undefined }))).toBe('hub-cloud')
    expect(reachOfProfile(makeProfile({ ...local, providerType: 'managed-local' }))).toBe(
      'hub-cloud',
    )
  })

  it.each([
    'gpt-oss:120b-cloud',
    'qwen3-coder:480b-cloud',
    'some-model:cloud',
    'X:CLOUD',
  ])('a local server that only forwards model %s is cloud', (model) => {
    expect(
      reachOfProfile(profileOfType('ollama', { baseUrl: 'http://localhost:11434/v1', model })),
    ).toBe('hub-cloud')
  })
})

describe('a base URL on the operator own network', () => {
  it.each([
    'http://127.0.0.1:11434/v1',
    'http://127.8.9.10',
    'http://localhost:1234/v1',
    'http://LOCALHOST:1234',
    'http://box.localhost',
    'http://10.0.0.7',
    'http://172.16.0.1',
    'http://172.31.255.254',
    'http://192.168.1.5:1234',
    'https://192.168.1.5',
    'http://169.254.10.10',
    'http://[::1]:8080',
    'http://[fd00::1]',
    'http://[fc00:1234::5]:11434/v1',
    'http://[fe80::1]',
    'http://[::ffff:192.168.1.5]',
    'http://[::ffff:c0a8:105]',
    'http://ollama',
    'http://nas-2:11434',
    'http://ollama.lan',
    'http://ollama.lan:11434/v1',
    'http://mac-mini.local:1234',
    'http://gpu.home.arpa',
    'http://gpu.internal',
    // The parser folds these into the address they are; the address is private.
    'http://0x7f.1',
    'http://2130706433',
    // a trailing dot on an address is dropped by the parser: it is still that address
    'http://192.168.1.5.',
  ])('%s is local', (url) => {
    expect(isLocalBaseUrl(url)).toBe(true)
  })

  it.each([
    // public names and addresses
    'https://api.example.com/v1',
    'http://example.com',
    'http://8.8.8.8',
    'http://172.15.0.1',
    'http://172.32.0.1',
    'http://192.169.1.1',
    'http://11.0.0.1',
    'http://[2001:db8::1]',
    'http://[2606:4700::1111]',
    // an address the hub cannot place: carrier NAT and overlay ranges, "any", translation prefixes
    'http://100.64.0.1',
    'http://100.100.100.100',
    'http://0.0.0.0',
    'http://[::]',
    'http://[64:ff9b::c0a8:105]',
    // IPv4-mapped IPv6 is the IPv4 it carries
    'http://[::ffff:8.8.8.8]',
    'http://[::ffff:808:808]',
    // credentials in the URL: the part before @ is not the host
    'http://192.168.1.5@example.com',
    'http://localhost@example.com/v1',
    'http://user:pw@192.168.1.5',
    'http://192.168.1.5:80@example.com',
    // an absolute name: a single label with a trailing dot is a public top-level name
    'http://ollama.',
    'http://ollama.lan.',
    'http://localhost.',
    // a local suffix inside, not at the end
    'http://ollama.lan.example.com',
    'http://localhost.example.com',
    'http://192.168.1.5.example.com',
    'http://notlocal.example',
    // the parser reads a backslash as a slash and drops tabs and newlines
    'http://example.com\\@192.168.1.5',
    'http://192.168.1.5\\@example.com',
    'http://exa\tmple.lan',
    ' http://192.168.1.5',
    // not http
    'ftp://192.168.1.5',
    'file:///etc/hosts',
    'ws://localhost:1234',
    // garbage
    '',
    'not a url',
    '192.168.1.5:1234',
    'http://',
    'http://999.1.1.1',
    'http://1.2.3',
    'http://[fd00::1',
  ])('%s is not', (url) => {
    expect(isLocalBaseUrl(url)).toBe(false)
  })
})

describe('what a person accepted', () => {
  it('accepting an online service accepts a local model; the reverse is not accepted', () => {
    expect(reachWithin('hub-local', 'hub-local')).toBe(true)
    expect(reachWithin('hub-local', 'hub-cloud')).toBe(true)
    expect(reachWithin('hub-cloud', 'hub-cloud')).toBe(true)
    expect(reachWithin('hub-cloud', 'hub-local')).toBe(false)
  })
})
