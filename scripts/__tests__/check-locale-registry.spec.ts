/**
 * `check-locale-registry` and the shrink-only baseline it runs on: one planted
 * violation of each kind is found, the registry and comments are not, and the
 * baseline refuses growth AND slack.
 */
import { describe, expect, it } from 'vitest'
import {
  findLocaleDeclarations,
  LOCALE_TABLE_ALLOWED,
  scanRepository,
} from '../check-locale-registry.ts'
import {
  compareToBaseline,
  countByBucket,
  readBaseline,
  serialiseBaseline,
} from '../i18n/lib/ratchet.ts'
import { stripComments } from '../lib/walk-sources.ts'
import { itRealTree } from './lib/real-tree.ts'
import * as path from 'node:path'

function scan(rel: string, source: string): readonly string[] {
  return findLocaleDeclarations([{ rel, code: stripComments(source) }]).map(
    (f) => `${f.kind}@${f.line}`,
  )
}

describe('check-locale-registry', () => {
  it('finds a spelled union, in either order', () => {
    expect(scan('packages/a/src/x.ts', "type L = 'en' | 'it'\n")).toEqual(['union@1'])
    expect(scan('packages/a/src/x.ts', "\nfunction f(l: 'it' | 'en') {}\n")).toEqual(['union@2'])
  })

  it('finds a spelled list, a z.enum of it included', () => {
    expect(scan('packages/a/src/x.ts', "const L = ['en', 'it'] as const\n")).toEqual(['list@1'])
    expect(scan('packages/a/src/x.ts', 'const S = z.enum(["en", "it"])\n')).toEqual(['list@1'])
  })

  it('finds a two-member en/it object type, on one line or two', () => {
    expect(scan('packages/a/src/x.ts', 'type T = { en: string; it: string }\n')).toEqual([
      'shape@1',
    ])
    expect(
      scan(
        'packages/a/src/x.ts',
        'interface T {\n  readonly en: string\n  readonly it: string\n}\n',
      ),
    ).toEqual(['shape@2'])
  })

  it('finds a per-language VALUE table, whatever its values are', () => {
    expect(scan('packages/a/src/x.ts', "const T = { en: 'Open', it: 'Aperto' }\n")).toEqual([
      'table@1',
    ])
    expect(scan('packages/a/src/x.ts', 'const T = {\n  en: enText,\n  it: itText,\n}\n')).toEqual([
      'table@2',
    ])
    expect(scan('packages/a/src/x.ts', 'const T = { en: pick(a, b), it: pick(c, d) }\n')).toEqual([
      'table@1',
    ])
  })

  it.each([
    ['reversed order', "const T = { it: 'Aperto', en: 'Open' }\n"],
    ['quoted keys', "const T = { 'en': 'Open', \"it\": 'Aperto' }\n"],
    ['computed keys', "const T = { ['en']: 'Open', ['it']: 'Aperto' }\n"],
    ['nested object values', "const T = { en: { title: 'Open' }, it: { title: 'Aperto' } }\n"],
    ['template values with ${}', 'const T = { en: `Open ${a}`, it: `Aperto ${a}` }\n'],
    ['a value containing ;', "const T = { en: 'Open; now', it: 'Aperto; ora' }\n"],
    ['a value over 200 characters', `const T = { en: '${'x'.repeat(300)}', it: 'y' }\n`],
    ['a shorthand pair', 'const T = { en, it }\n'],
    ['a function per language', 'const T = { en: (n) => `${n} cams`, it: (n) => `${n} camere` }\n'],
    ['a value spread over lines', "const T = {\n  en:\n    'Open',\n  it:\n    'Aperto',\n}\n"],
  ])('finds a per-language table with %s', (_label, source) => {
    expect(scan('packages/a/src/x.ts', source)).toEqual([expect.stringMatching(/^table@/)])
  })

  it('leaves catalog FILES assembled per language, schemas and types alone', () => {
    const files = "import en from './en.json'\nimport it from './it.json'\n"
    expect(scan('packages/a/src/x.ts', `${files}const B = { en, it }\n`)).toEqual([])
    expect(scan('packages/a/src/x.ts', `${files}const B = { en: en, it: it }\n`)).toEqual([])
    expect(
      scan(
        'packages/a/src/x.ts',
        `${files}const R = { en: { translation: en }, it: { translation: it } }\n`,
      ),
    ).toEqual([])
    // the same shape over names that are NOT json imports is a table
    expect(scan('packages/a/src/x.ts', "import en from './en.ts'\nconst B = { en, it }\n")).toEqual(
      [expect.stringMatching(/^table@/)],
    )
    expect(
      scan('packages/a/src/x.ts', 'const S = z.object({ it: z.string(), en: z.string() })\n'),
    ).toEqual([])
    expect(
      scan('packages/a/src/x.ts', 'type T = { en: { a: string }; it: { a: string } }\n'),
    ).toEqual([])
  })

  it('leaves catalog FILES a CommonJS file loads by name with require', () => {
    const files = "const en = require('./page.en.json')\nconst it = require('./page.it.json')\n"
    expect(scan('packages/a/lambda/x.js', `${files}const B = { en, it }\n`)).toEqual([])
    expect(scan('packages/a/lambda/x.js', `${files}const B = { en: en, it: it }\n`)).toEqual([])
    // a require of a module that is not a json file is not a catalog file
    expect(
      scan('packages/a/lambda/x.js', "const en = require('./en.js')\nconst B = { en, it }\n"),
    ).toEqual([expect.stringMatching(/^table@/)])
    // and a literal table next to the requires is still a table
    expect(
      scan('packages/a/lambda/x.js', `${files}const B = { en: { a: 'x' }, it: { a: 'y' } }\n`),
    ).toEqual([expect.stringMatching(/^table@/)])
  })

  it('honours each allow-list entry, and refuses the same content anywhere else', () => {
    const source = "const nameI18n = { en: 'Open', it: 'Aperto' }\n"
    expect(LOCALE_TABLE_ALLOWED.size).toBeGreaterThan(0)
    for (const rel of LOCALE_TABLE_ALLOWED) {
      expect(scan(rel, source), rel).toEqual([])
      expect(scan(`${rel}.copy.ts`, source), `${rel} elsewhere`).toEqual([
        expect.stringMatching(/^table@/),
      ])
    }
  })

  it('leaves the wire schemas, types and the explicit allow-list alone', () => {
    expect(
      scan(
        'packages/a/src/x.ts',
        'const S = z.object({ en: z.string().min(1), it: z.string() })\n',
      ),
    ).toEqual([])
    expect(scan('packages/a/src/x.ts', 'const x = { en: 1 }\nconst y = { it: 2 }\n')).toEqual([])
    expect(
      scan(
        'packages/types/src/remote/remote-builtin-components.ts',
        "const nameI18n = { en: 'Open', it: 'Aperto' }\n",
      ),
    ).toEqual([])
    expect(scan('packages/a/src/__fixtures__/x.ts', "const T = { en: 'a', it: 'b' }\n")).toEqual([])
  })

  it('does not judge comments, the registry, generated code or fixtures', () => {
    expect(scan('packages/a/src/x.ts', "// was 'en' | 'it'\n/* ['en', 'it'] */\n")).toEqual([])
    expect(scan('packages/types/src/i18n/locales.ts', "const L = ['en', 'it'] as const\n")).toEqual(
      [],
    )
    expect(scan('packages/a/src/generated/x.ts', "type L = 'en' | 'it'\n")).toEqual([])
    expect(scan('scripts/ui/shots/fixtures/x.ts', "const l = ['en', 'it']\n")).toEqual([])
  })

  it('leaves the registry types alone', () => {
    expect(
      scan(
        'packages/a/src/x.ts',
        "import type { Locale } from '@dominevo/types'\ntype L = Locale\n",
      ),
    ).toEqual([])
  })

  it('finds a two-language choice written as code', () => {
    const f = 'packages/a/src/x.ts'
    expect(scan(f, "const t = lang === 'it' ? 'Ciao' : 'Hello'\n")).toEqual(['choice@1'])
    expect(scan(f, "const t = locale !== 'en' ? `Ciao ${n}` : 'Hello'\n")).toEqual(['choice@1'])
    expect(
      scan(f, "function f(l: string) {\n  if (l === 'it') return 'Ciao'\n  return 'Hello'\n}\n"),
    ).toEqual(['choice@2'])
    expect(
      scan(
        f,
        "function f(l: string) {\n  switch (l) {\n    case 'en':\n      return 'Hello'\n    case 'it':\n      return 'Ciao'\n  }\n}\n",
      ),
    ).toEqual(['choice@2'])
    expect(scan(f, "const m = Object.fromEntries([['en', 'Hello'], ['it', 'Ciao']])\n")).toEqual([
      'choice@1',
    ])
    expect(scan(f, "const m = new Map([['en', 'Hello'], ['it', 'Ciao']])\n")).toEqual(['choice@1'])
  })

  it('counts a chain of ternaries once, and leaves non-text branches alone', () => {
    const f = 'packages/a/src/x.ts'
    expect(scan(f, "const t = l === 'it' ? 'Ciao' : l === 'en' ? 'Hello' : 'Hi'\n")).toEqual([
      'choice@1',
    ])
    expect(scan(f, "const tag = lang === 'it' ? 'it-IT' : 'en-US'\n")).toEqual([])
    expect(scan(f, "const n = lang === 'it' ? 1 : 2\n")).toEqual([])
    expect(scan(f, "const pick = lang === 'it' ? itCatalog : enCatalog\n")).toEqual([])
    expect(scan(f, "if (lang === 'it') {\n  load()\n}\n")).toEqual([])
    expect(scan(f, "const x = lang === 'fr' ? 'Bonjour' : 'Hello'\n")).toEqual([])
  })

  itRealTree('the tree matches its baseline exactly', () => {
    const root = path.resolve(import.meta.dirname, '..', '..')
    const counts = countByBucket(scanRepository(root).map((f) => f.file))
    const verdict = compareToBaseline(counts, readBaseline('check-locale-registry'))
    expect(verdict.grown).toEqual([])
    expect(verdict.shrunk).toEqual([])
  })
})

describe('the shrink-only baseline', () => {
  const counts = new Map([
    ['a.ts', 2],
    ['b.ts', 1],
  ])

  it('passes when the tree equals the pin', () => {
    expect(compareToBaseline(counts, { 'a.ts': 2, 'b.ts': 1 })).toEqual({
      grown: [],
      shrunk: [],
      total: 3,
    })
  })

  it('reports a bucket above its pin and a bucket the pin does not name', () => {
    expect(compareToBaseline(counts, { 'a.ts': 1 }).grown).toEqual([
      { bucket: 'a.ts', pinned: 1, actual: 2 },
      { bucket: 'b.ts', pinned: 0, actual: 1 },
    ])
  })

  it('reports slack: a pin above the tree, a pinned bucket that is gone', () => {
    expect(compareToBaseline(counts, { 'a.ts': 3, 'b.ts': 1, 'c.ts': 4 }).shrunk).toEqual([
      { bucket: 'a.ts', pinned: 3, actual: 2 },
      { bucket: 'c.ts', pinned: 4, actual: 0 },
    ])
  })

  it('writes sorted buckets and drops the empty ones', () => {
    expect(
      serialiseBaseline(
        new Map([
          ['b.ts', 1],
          ['a.ts', 2],
          ['z.ts', 0],
        ]),
      ),
    ).toBe('{\n  "a.ts": 2,\n  "b.ts": 1\n}\n')
  })
})
