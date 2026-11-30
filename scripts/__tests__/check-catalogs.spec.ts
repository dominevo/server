/**
 * `check-catalogs`: a whole fixture passes, and one planted violation of each
 * kind is reported as that kind and nothing else.
 */
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { sourceHash } from '../../packages/types/src/i18n/source-hash.ts'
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

  describe('framework namespaces carry the hash of the English each translation was made from (D1112)', () => {
    const FRAMEWORK_EN = { 'switch.on': 'Turn on', 'switch.off': 'Turn off' }
    const FRAMEWORK_IT = { 'switch.on': 'Accendi', 'switch.off': 'Spegni' }
    const FRESH = { 'switch.on': sourceHash('Turn on'), 'switch.off': sourceHash('Turn off') }

    function caps(
      en: unknown,
      it_: unknown,
      sources: unknown,
      over: Partial<CatalogPackage> = {},
    ): Partial<CatalogCheckInput> {
      return {
        sources: [],
        packages: [
          SERVER,
          {
            pkg: 'packages/types',
            namespace: 'caps',
            dir: 'packages/types/i18n/caps',
            published: true,
            files: new Map<string, unknown>([
              ['en', en],
              ['it', it_],
            ]),
            sources: new Map<string, unknown>([['it', sources]]),
            ...over,
          },
        ],
        reservedNamespaces: new Map<string, string | null>([
          ['server', 'packages/system'],
          ['caps', 'packages/types'],
        ]),
      }
    }

    it('passes a whole, fresh catalog held by packages/types', () => {
      expect(kinds(caps(FRAMEWORK_EN, FRAMEWORK_IT, FRESH))).toEqual([])
    })

    it('refuses a translation with no sources entry', () => {
      expect(
        kinds(caps(FRAMEWORK_EN, FRAMEWORK_IT, { 'switch.on': sourceHash('Turn on') })),
      ).toEqual(['missing-source:switch.off'])
    })

    it('refuses a stale hash: the English changed after the translation', () => {
      expect(
        kinds(caps({ ...FRAMEWORK_EN, 'switch.on': 'Switch on' }, FRAMEWORK_IT, FRESH)),
      ).toEqual(['stale-source:switch.on'])
    })

    it('refuses an orphan translation key the English file no longer has', () => {
      expect(
        kinds(
          caps(
            FRAMEWORK_EN,
            { ...FRAMEWORK_IT, 'gone.label': 'Via' },
            {
              ...FRESH,
              'gone.label': sourceHash('Gone'),
            },
          ),
        ),
      ).toContain('extra-key:gone.label')
    })

    it('refuses a sources entry with no translation and no English', () => {
      expect(
        kinds(caps(FRAMEWORK_EN, FRAMEWORK_IT, { ...FRESH, 'ghost.key': 'deadbeef' })),
      ).toEqual(['orphan-source:ghost.key'])
    })

    it('holds Italian to strict key parity', () => {
      expect(kinds(caps(FRAMEWORK_EN, { 'switch.on': 'Accendi' }, FRESH))).toContain(
        'missing-key:switch.off',
      )
    })

    it('refuses a sources file that is not a flat map of hashes', () => {
      expect(kinds(caps(FRAMEWORK_EN, FRAMEWORK_IT, { 'switch.on': { nested: 1 } }))).toContain(
        'not-flat:a sources file is a flat map of key to hash',
      )
    })

    it('does not list a framework key as unused: the generator, not a source scan, names it', () => {
      expect(
        findUnusedKeys(input(caps(FRAMEWORK_EN, FRAMEWORK_IT, FRESH))).filter(
          (u) => u.namespace === 'caps',
        ),
      ).toEqual([])
    })

    it('refuses any package but packages/types to hold `caps`', () => {
      expect(kinds(caps(FRAMEWORK_EN, FRAMEWORK_IT, FRESH, { pkg: 'packages/other' }))).toContain(
        'reserved-namespace:namespace "caps" is reserved for the framework',
      )
    })
  })

  itRealTree('the repository catalogs are whole', () => {
    const root = path.resolve(import.meta.dirname, '..', '..')
    expect(checkCatalogs(loadCatalogCheckInput(root))).toEqual([])
  })
})
