/**
 * `check-catalogs`: a whole fixture passes, and one planted violation of each
 * kind is reported as that kind and nothing else.
 */
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCatalogCheckInput } from '../check-catalogs.ts'
import {
  checkCatalogs,
  findUnusedKeys,
  type CatalogCheckInput,
  type CatalogPackage,
  type CatalogSource,
} from '../i18n/lib/catalog-check.ts'
import { itRealTree } from './lib/real-tree.ts'

const EN = { 'conn.host.label': 'Host', 'conn.greeting': 'Hello {name}' }
const IT = { 'conn.host.label': 'Host', 'conn.greeting': 'Ciao {name}' }

function pkg(over: Partial<CatalogPackage> = {}): CatalogPackage {
  return {
    pkg: 'packages/addon-demo',
    namespace: 'demo',
    dir: 'packages/addon-demo/i18n',
    published: true,
    files: new Map<string, unknown>([
      ['en', EN],
      ['it', IT],
    ]),
    ...over,
  }
}

const SERVER: CatalogPackage = {
  pkg: 'packages/system',
  namespace: 'server',
  dir: 'packages/system/src/i18n',
  published: true,
  files: new Map<string, unknown>([
    ['en', { 'device.not-found': 'Device {id} not found' }],
    ['it', { 'device.not-found': 'Dispositivo {id} non trovato' }],
  ]),
}

const SOURCES: readonly CatalogSource[] = [
  {
    rel: 'packages/addon-demo/src/schema.ts',
    source:
      "const f = { key: 'host', label: 'Host', labelKey: 'demo:conn.host.label' }\n" +
      "throw userError('device.not-found', { id }, 'Device not found')\n",
  },
]

function input(over: Partial<CatalogCheckInput> = {}): CatalogCheckInput {
  return {
    packages: [SERVER, pkg()],
    sources: SOURCES,
    locales: ['en', 'it'],
    errorNamespace: 'server',
    reservedNamespaces: new Map<string, string | null>([
      ['server', 'packages/system'],
      ['caps', null],
    ]),
    ...over,
  }
}

function kinds(over: Partial<CatalogCheckInput>): readonly string[] {
  return checkCatalogs(input(over)).map((p) => `${p.kind}:${p.detail}`)
}

function withFiles(en: unknown, it_: unknown): Partial<CatalogCheckInput> {
  return {
    packages: [
      SERVER,
      pkg({
        files: new Map<string, unknown>([
          ['en', en],
          ['it', it_],
        ]),
      }),
    ],
  }
}

describe('check-catalogs', () => {
  it('passes a whole fixture', () => {
    expect(checkCatalogs(input())).toEqual([])
  })

  it('reports a key missing from the translation', () => {
    expect(kinds(withFiles(EN, { 'conn.host.label': 'Host' }))).toEqual([
      'missing-key:conn.greeting',
    ])
  })

  it('reports a key only the translation has', () => {
    expect(kinds(withFiles(EN, { ...IT, 'conn.gone': 'Vecchio' }))).toEqual(['extra-key:conn.gone'])
  })

  it('reports a placeholder the translation renamed', () => {
    expect(kinds(withFiles(EN, { ...IT, 'conn.greeting': 'Ciao {nome}' }))).toEqual([
      'placeholder-mismatch:conn.greeting: {nome} instead of {name}',
    ])
  })

  it('reports an empty text, in either language', () => {
    expect(kinds(withFiles(EN, { ...IT, 'conn.host.label': ' ' }))).toEqual([
      'empty-value:conn.host.label',
    ])
    expect(
      kinds(withFiles({ ...EN, 'conn.host.label': '' }, { ...IT, 'conn.host.label': '' })),
    ).toEqual(['empty-value:conn.host.label', 'empty-value:conn.host.label'])
  })

  it('reports a file that is not a flat map, and a missing language', () => {
    expect(kinds(withFiles(EN, { conn: { host: 'Host' } }))).toEqual([
      'not-flat:a catalog is a flat map of key to text',
    ])
    expect(
      kinds({ packages: [SERVER, pkg({ files: new Map<string, unknown>([['en', EN]]) })] }),
    ).toEqual(['missing-language:it.json'])
  })

  it('reports a reference no catalog has, and leaves a computed one alone', () => {
    const sources: readonly CatalogSource[] = [
      {
        rel: 'packages/addon-demo/src/schema.ts',
        source:
          "const a = { label: 'Port', labelKey: 'demo:conn.port.label' }\n" +
          "const b = { label: 'X', labelKey: 'other:conn.host.label' }\n" +
          'const c = { label: x, labelKey: `demo:${prefix}.label` }\n',
      },
    ]
    expect(kinds({ sources })).toEqual([
      'unknown-reference:demo:conn.port.label',
      'unknown-reference:other:conn.host.label',
    ])
  })

  it('reports two different English texts on one key', () => {
    const sources: readonly CatalogSource[] = [
      {
        rel: 'packages/addon-demo/src/schema.ts',
        source:
          "const a = { key: 'host', label: 'Host', labelKey: 'demo:conn.host.label' }\n" +
          "const b = {\n  key: 'host',\n  label: 'Server ' + 'name',\n  labelKey: 'demo:conn.host.label',\n}\n" +
          "const c = { key: 'host', label: computed, labelKey: 'demo:conn.host.label' }\n",
      },
    ]
    expect(kinds({ sources })).toEqual([
      'text-differs:demo:conn.host.label: the source says "Server name", the catalog "Host"',
    ])
  })

  it('reports an error code the server catalog does not have', () => {
    const sources: readonly CatalogSource[] = [
      {
        rel: 'server/backend/src/x.ts',
        source:
          "throw userError('device.gone', undefined, 'Gone')\n" +
          "throw trpcUserError('NOT_FOUND', 'auth.unknown-code', undefined, 'No')\n",
      },
    ]
    expect(kinds({ sources })).toEqual([
      'unknown-error-code:device.gone',
      'unknown-error-code:auth.unknown-code',
    ])
  })

  it('reports a namespace claimed twice, a reserved one, and an unpublished catalog', () => {
    expect(
      kinds({
        packages: [SERVER, pkg(), pkg({ pkg: 'packages/demo', dir: 'packages/demo/i18n' })],
      }),
    ).toEqual(['namespace-collision:namespace "demo" is already held by packages/addon-demo'])
    expect(kinds({ packages: [SERVER, pkg({ namespace: 'caps' })] })).toContain(
      'reserved-namespace:namespace "caps" is reserved for the framework',
    )
    expect(kinds({ packages: [SERVER, pkg({ published: false })] })).toEqual([
      'not-published:packages/addon-demo/i18n is not covered by the package\'s "files"',
    ])
  })

  it('lists the keys no source names', () => {
    expect(findUnusedKeys(input())).toEqual([{ namespace: 'demo', key: 'conn.greeting' }])
  })

  it('counts a manifest.<addon id> key as used when the package declares that addon', () => {
    const manifestKeys = {
      'manifest.demo-addon.name': 'Demo',
      'manifest.demo-addon.description': 'A demo',
      'manifest.other.name': 'Other',
    }
    const withManifest = pkg({
      addonIds: ['demo-addon'],
      files: new Map<string, unknown>([
        ['en', manifestKeys],
        ['it', manifestKeys],
      ]),
    })
    expect(findUnusedKeys({ ...input(), packages: [withManifest, SERVER] })).toEqual([
      { namespace: 'demo', key: 'manifest.other.name' },
    ])
  })

  itRealTree('the repository catalogs are whole', () => {
    const root = path.resolve(import.meta.dirname, '..', '..')
    expect(checkCatalogs(loadCatalogCheckInput(root))).toEqual([])
  })
})
