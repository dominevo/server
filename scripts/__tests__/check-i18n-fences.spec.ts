/**
 * The pinned translation fences (`check-schema-text-keyed`,
 * `check-user-error-coded`, `check-no-inline-l10n`, `check-addon-page-i18n`,
 * `check-admin-date-locale`, `check-manifest-text-keyed`): each judge finds a
 * planted violation, leaves the correct spelling alone, and the tree matches
 * the baseline each script pins.
 */
import { describe, expect, it } from 'vitest'
import { loadManifests } from '../check-manifest-text-keyed.ts'
import { productSources, REPO_ROOT } from '../i18n/lib/fence-runner.ts'
import { compareToBaseline, countByBucket, readBaseline } from '../i18n/lib/ratchet.ts'
import {
  findAddonPageText,
  findInlineL10n,
  findUncodedErrors,
  findUnkeyedManifestText,
  findUnkeyedSchemaText,
  findUnlocalisedFormats,
  packageOf,
  type FenceFinding,
  type FenceSource,
} from '../i18n/lib/text-fences.ts'
import { stripComments } from '../lib/walk-sources.ts'
import { itRealTree } from './lib/real-tree.ts'

function file(rel: string, source: string): FenceSource {
  return { rel, source, code: stripComments(source) }
}

function lines(findings: readonly FenceFinding[]): readonly string[] {
  return findings.map((f) => `${f.bucket}@${f.line}`)
}

describe('translation fences', () => {
  it('counts a finding under its package', () => {
    expect(packageOf('packages/addon-demo/src/a/b.ts')).toBe('packages/addon-demo')
    expect(packageOf('server/backend/src/api/x.ts')).toBe('server/backend')
  })

  it('schema text: finds a label without its key, not one that has it', () => {
    const bare = `export function buildDemoSchema(): ConfigUISchema {
  return { sections: [{ id: 'main', title: 'Main', fields: [
    { type: 'text', key: 'host', label: 'Host' },
  ] }] }
}
`
    const found = findUnkeyedSchemaText([file('packages/addon-demo/src/demo-schema.ts', bare)])
    expect(found.map((f) => f.what)).toEqual([
      'demo.s_main.title: Main',
      'demo.s_main.host.label: Host',
    ])
    const keyed = `export function buildDemoSchema(): ConfigUISchema {
  return { sections: [{ id: 'main', title: 'Main', titleKey: 'demo:demo.s_main.title', fields: [
    { type: 'text', key: 'host', label: 'Host', labelKey: 'demo:demo.s_main.host.label' },
  ] }] }
}
`
    expect(findUnkeyedSchemaText([file('packages/addon-demo/src/demo-schema.ts', keyed)])).toEqual(
      [],
    )
  })

  it('errors: finds a literal TRPCError anywhere and a literal Error in a router', () => {
    const src =
      "throw new TRPCError({ code: 'NOT_FOUND', message: 'No such device' })\n" +
      "throw new Error('Device is offline')\n"
    expect(
      lines(findUncodedErrors([file('server/backend/src/api/trpc/x.router.ts', src)])),
    ).toEqual(['server/backend@1', 'server/backend@2'])
    expect(lines(findUncodedErrors([file('packages/addon-demo/src/x.ts', src)]))).toEqual([
      'packages/addon-demo@1',
    ])
    expect(lines(findUncodedErrors([file('packages/addon-demo/src/x.ts', src)], true))).toEqual([
      'packages/addon-demo@1',
      'packages/addon-demo@2',
    ])
  })

  it('errors: leaves a coded error, a computed message and a marked invariant alone', () => {
    const src =
      "throw trpcUserError('NOT_FOUND', 'device.not-found', { id }, 'Device not found')\n" +
      "throw new TRPCError({ code: 'BAD_REQUEST', message: reason })\n" +
      '// i18n-internal: unreachable unless the registry is corrupt\n' +
      "throw new Error('registry returned two owners')\n" +
      "throw new Error('no row') // i18n-internal: asserted by the caller\n" +
      "// throw new Error('commented out')\n"
    expect(findUncodedErrors([file('server/backend/src/api/trpc/x.router.ts', src)])).toEqual([])
  })

  it('inline pair: finds two languages in one literal, and a two-language call anywhere', () => {
    const pair =
      'const L = {\n  en: \'Open\',\n  it: \'Aperto\',\n}\nconst M = { en: "On", it: "Acceso" }\n'
    expect(lines(findInlineL10n([file('packages/ui-library/src/x.ts', pair)]))).toEqual([
      'packages/ui-library@2',
      'packages/ui-library@5',
    ])
    const call = "const v = t('Open', 'Aperto')\n"
    expect(lines(findInlineL10n([file('packages/types/src/capabilities/x.cap.ts', call)]))).toEqual(
      ['packages/types@1'],
    )
    expect(lines(findInlineL10n([file('packages/addon-admin-ui/src/x.tsx', call)]))).toEqual([
      'packages/addon-admin-ui@1',
    ])
  })

  it('two-language call: refuses t() and heroText() with two literals, lets a key with its default pass', () => {
    const refused =
      "const a = heroText('Open', 'Aperto')\nconst b = t(`Open`, `Aperto`)\nconst c = t(\"Open\", 'Aperto')\n"
    expect(lines(findInlineL10n([file('server/backend/src/x.ts', refused)]))).toEqual([
      'server/backend@1',
      'server/backend@2',
      'server/backend@3',
    ])
    const passes =
      "const a = t('door.open', 'Open')\nconst b = t(`door.${g}.open`, 'Open')\nconst c = t('door.open', { n })\nconst d = format('Open', 'Aperto')\nconst e = obj.t('Open', 'Aperto')\n"
    expect(findInlineL10n([file('packages/ui-library/src/x.ts', passes)])).toEqual([])
  })

  it('inline pair: leaves English alone, and a type', () => {
    const src =
      "const a = { en: 'Open' }\nconst b = t('door.open')\ninterface L { en: string; it: string }\n"
    expect(findInlineL10n([file('packages/types/src/x.ts', src)])).toEqual([])
  })

  it('addon page: finds visible text in an addon .tsx, not in the admin app or a .ts', () => {
    const src = 'export function Page() {\n  return <Button>Save changes</Button>\n}\n'
    expect(lines(findAddonPageText([file('packages/addon-demo/src/pages/Page.tsx', src)]))).toEqual(
      ['packages/addon-demo@2'],
    )
    expect(findAddonPageText([file('packages/addon-admin-ui/src/pages/Page.tsx', src)])).toEqual([])
    expect(findAddonPageText([file('packages/addon-demo/src/pages/page.ts', src)])).toEqual([])
    const translated = "export function Page() {\n  return <Button>{t('save')}</Button>\n}\n"
    expect(findAddonPageText([file('packages/addon-demo/src/pages/Page.tsx', translated)])).toEqual(
      [],
    )
  })

  it('date locale: finds a call with no locale or a fixed one, in admin and ui-library only', () => {
    const src =
      'a.toLocaleString()\n' +
      'b.toLocaleDateString(undefined, opts)\n' +
      'c.toLocaleTimeString([], opts)\n' +
      "d.toLocaleString('en-US')\n" +
      'new Intl.DateTimeFormat()\n' +
      "new Intl.NumberFormat('en-GB', opts)\n"
    expect(lines(findUnlocalisedFormats([file('packages/ui-library/src/x.ts', src)]))).toEqual([
      'packages/ui-library@1',
      'packages/ui-library@2',
      'packages/ui-library@3',
      'packages/ui-library@4',
      'packages/ui-library@5',
      'packages/ui-library@6',
    ])
    expect(findUnlocalisedFormats([file('packages/addon-demo/src/x.ts', src)])).toEqual([])
  })

  it('date locale: leaves a call that passes the active locale alone', () => {
    const src =
      'a.toLocaleString(locale)\nb.toLocaleTimeString(lang, opts)\nnew Intl.DateTimeFormat(locale, opts)\n'
    expect(findUnlocalisedFormats([file('packages/addon-admin-ui/src/x.ts', src)])).toEqual([])
  })

  it('manifest: finds a name or description without its key', () => {
    const addons = [{ id: 'demo', name: 'Demo', description: 'A demo addon' }, { id: 'bare' }]
    expect(
      findUnkeyedManifestText([
        { pkg: 'packages/addon-demo', addons, catalogKeys: new Set(['manifest.demo.name']) },
      ]).map((f) => f.what),
    ).toEqual(['manifest.demo.description: A demo addon'])
    expect(
      findUnkeyedManifestText([
        {
          pkg: 'packages/addon-demo',
          addons,
          catalogKeys: new Set(['manifest.demo.name', 'manifest.demo.description']),
        },
      ]),
    ).toEqual([])
  })

  itRealTree(
    'the tree matches every pinned baseline',
    () => {
      const sources = productSources(REPO_ROOT)
      const fences: ReadonlyArray<readonly [string, readonly FenceFinding[]]> = [
        ['check-schema-text-keyed', findUnkeyedSchemaText(sources)],
        ['check-user-error-coded', findUncodedErrors(sources)],
        ['check-no-inline-l10n', findInlineL10n(sources)],
        ['check-addon-page-i18n', findAddonPageText(sources)],
        ['check-admin-date-locale', findUnlocalisedFormats(sources)],
        ['check-manifest-text-keyed', findUnkeyedManifestText(loadManifests(REPO_ROOT))],
      ]
      for (const [name, findings] of fences) {
        const verdict = compareToBaseline(
          countByBucket(findings.map((f) => f.bucket)),
          readBaseline(name),
        )
        expect({ name, grown: verdict.grown, shrunk: verdict.shrunk }).toEqual({
          name,
          grown: [],
          shrunk: [],
        })
      }
    },
    60_000,
  )
})
